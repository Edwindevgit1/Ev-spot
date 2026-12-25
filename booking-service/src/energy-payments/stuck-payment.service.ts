import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ObjectId } from "bson";
import { StationClient } from "../clients/station/station.client";
import { ERROR_CODES } from "../constants/error-codes";
import { STUCK_PAYMENT_MESSAGES } from "../constants/messages";
import type { Filter } from "../database/collection";
import { NotificationsService } from "../notifications/notifications.service";
import { AppError } from "../utils/app-error";
import { isId } from "../utils/object-id";
import type { IPaymentAudit } from "./domain/energy-payment";
import type { PayableSession, SessionKind } from "./domain/payable-session";
import { PAYOUT_RETRY_BASE_MS } from "./energy-payment.constants";
import { EnergyPaymentService } from "./energy-payment.service";
import { MAX_CORRECTIONS } from "./owner-payment-view";
import { revisionFilter, revisionOf } from "./payment-revision";
import { SESSION_ADAPTERS, type SessionAdapter } from "./session-adapters";

/*
 * Phase 7e: what an owner or an admin may do to a payment that is stuck. Both actions are one conditional update of the session
 * that also appends the audit entry, so the change and its record are written together or not at all, and both are refused
 * (never merged) once a payment attempt holds the session. The conditions are in the update's filter, not in a read before it:
 *   - the session is still awaiting payment;
 *   - no payment attempt holds it (payment.state missing or due);
 *   - it is the payment revision that was read (and the amount).
 * A payment claim is pinned to the same revision (EnergyPaymentService.claim), so a correction and a payment claim can never
 * both win: whichever writes first makes the other's condition false. Nothing here debits or credits a wallet, except that a
 * booking write-off records the owner's fee payout, which the energy payment engine applies (crash-safe, retried by its sweep).
 */

export { MAX_CORRECTIONS } from "./owner-payment-view";
export const CORRECTION_MIN_REASON = 3;
export const WRITE_OFF_MIN_REASON = 10;

const conflict = (message: string, code: string = ERROR_CODES.VALIDATION) => new AppError(message, HttpStatus.CONFLICT, code);
const filter = (f: Record<string, unknown>): Filter => f as unknown as Filter;
const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export interface StuckPaymentOptions {
  now?: () => Date;
  /** For tests only: runs after the session's update is written and before anything that follows it. Throwing is a crash there. */
  afterStep?: (step: "correction_written" | "write_off_written", sessionId: string) => void | Promise<void>;
}

/** The clock, and what the tests listen to. The running service uses the defaults. */
export const STUCK_PAYMENT_OPTIONS = "stuck-payments:options";

@Injectable()
export class StuckPaymentService {
  constructor(
    @Inject(SESSION_ADAPTERS) private readonly adapters: SessionAdapter[],
    private readonly stationClient: StationClient,
    private readonly energyPaymentService: EnergyPaymentService,
    private readonly notificationsService: NotificationsService,
    @Optional() @Inject(STUCK_PAYMENT_OPTIONS) private readonly options: StuckPaymentOptions = {},
  ) {}

  private adapter(kind: SessionKind): SessionAdapter {
    const a = this.adapters.find((x) => x.kind === kind);
    if (!a) throw new Error(`No payable session adapter for ${kind}.`);
    return a;
  }
  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** Why an update that matched nothing did: the session's state now, as a refusal the caller can show. */
  private async whyNot(a: SessionAdapter, id: ObjectId): Promise<AppError> {
    const now = await a.model.findOne(filter({ _id: id }));
    if (!now || now.status !== "awaiting_payment") return conflict(STUCK_PAYMENT_MESSAGES.NOT_AWAITING_PAYMENT);
    if (now.payment?.state === "processing") return conflict(STUCK_PAYMENT_MESSAGES.IN_PROGRESS, ERROR_CODES.PAYMENT_IN_PROGRESS);
    if ((now.payment?.corrections ?? 0) >= MAX_CORRECTIONS) return conflict(STUCK_PAYMENT_MESSAGES.CORRECTION_LIMIT, ERROR_CODES.CORRECTION_LIMIT_REACHED);
    return conflict(STUCK_PAYMENT_MESSAGES.CHANGED_MEANWHILE);
  }

  private refusal(s: PayableSession, a: SessionAdapter): AppError | null {
    if (s.status !== "awaiting_payment" || a.dueOf(s) <= 0) return conflict(STUCK_PAYMENT_MESSAGES.NOT_AWAITING_PAYMENT);
    if (s.payment?.state === "processing") return conflict(STUCK_PAYMENT_MESSAGES.IN_PROGRESS, ERROR_CODES.PAYMENT_IN_PROGRESS);
    return null;
  }

  /** The conditions both actions put in the update's filter, from the revision that was read. */
  private pinned(a: SessionAdapter, s: PayableSession): Record<string, unknown> {
    return {
      _id: s._id,
      status: "awaiting_payment",
      ...a.amountFilter(a.dueOf(s)),
      $and: [{ $or: [{ "payment.state": { $exists: false } }, { "payment.state": "due" }] }, revisionFilter(s.payment)],
    };
  }

  /** The checks on a corrected energy, shared by the correction and its preview so they can never disagree. */
  private priced(a: SessionAdapter, session: PayableSession, kwhEntered: number): { kwh: number; price: { set: Record<string, unknown>; duePaise: number } } {
    const kwh = Math.round(kwhEntered * 100) / 100;
    if (!(Number.isFinite(kwhEntered) && kwh > 0 && kwhEntered <= a.batteryKwhOf(session))) throw new AppError(STUCK_PAYMENT_MESSAGES.KWH_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (kwh === a.kwhOf(session)) throw new AppError(STUCK_PAYMENT_MESSAGES.KWH_UNCHANGED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const price = a.priceFor(session, kwh);
    if (price.duePaise <= 0) throw new AppError(STUCK_PAYMENT_MESSAGES.CORRECTION_NO_PAYMENT_DUE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return { kwh, price };
  }

  /** The owner's station's session, or not found (also for another owner's session: nothing about it is revealed). */
  private async ownedSession(a: SessionAdapter, ownerId: string, id: string): Promise<PayableSession> {
    const stations = await this.stationClient.findByOwner(ownerId);
    const stationIds = stations.map((s) => s._id as ObjectId);
    const session = stationIds.length && isId(id) ? await a.model.findOne(filter({ _id: id, stationId: { $in: stationIds } })) : null;
    if (!session) throw new AppError(a.notFoundMessage, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return session;
  }

  /**
   * What a correction to `kwhEntered` would do, priced by the server: the amount now and the amount after. Read-only and
   * non-binding (the correction is checked again, and priced again, when it is made). Refuses for the same reasons the correction does.
   */
  async previewCorrection(kind: SessionKind, ownerId: string, id: string, kwhEntered: number): Promise<{ currentKwh: number; currentPaise: number; proposedKwh: number; proposedPaise: number }> {
    const a = this.adapter(kind);
    const session = await this.ownedSession(a, ownerId, id);
    const refused = this.refusal(session, a);
    if (refused) throw refused;
    if ((session.payment?.corrections ?? 0) >= MAX_CORRECTIONS) throw conflict(STUCK_PAYMENT_MESSAGES.CORRECTION_LIMIT, ERROR_CODES.CORRECTION_LIMIT_REACHED);
    const { kwh, price } = this.priced(a, session, kwhEntered);
    return { currentKwh: a.kwhOf(session), currentPaise: a.dueOf(session), proposedKwh: kwh, proposedPaise: price.duePaise };
  }

  /* ---------------------------------------------------------------- the owner corrects the energy */

  /**
   * The owner of the station corrects the energy delivered, while the payment is due and nobody is paying. Either direction;
   * at most MAX_CORRECTIONS times; more than 0 kWh and no more than the battery holds (compared as entered, before rounding, as
   * when the session was finished). The amount due is priced as it always is. The driver is told the new amount.
   */
  async correctEnergy(kind: SessionKind, ownerId: string, id: string, kwhEntered: number, reason: string): Promise<PayableSession> {
    const a = this.adapter(kind);
    const reasonText = reason.trim();
    if (reasonText.length < CORRECTION_MIN_REASON) throw new AppError(STUCK_PAYMENT_MESSAGES.REASON_SHORT_CORRECTION, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);

    const session = await this.ownedSession(a, ownerId, id);

    const refused = this.refusal(session, a);
    if (refused) throw refused;
    const used = session.payment?.corrections ?? 0;
    if (used >= MAX_CORRECTIONS) throw conflict(STUCK_PAYMENT_MESSAGES.CORRECTION_LIMIT, ERROR_CODES.CORRECTION_LIMIT_REACHED);

    const { kwh, price } = this.priced(a, session, kwhEntered);

    const before = a.dueOf(session);
    const entry: IPaymentAudit = {
      at: this.now(),
      action: "energy_corrected",
      actorId: new ObjectId(ownerId),
      actorRole: "owner",
      reason: reasonText,
      kwhBefore: a.kwhOf(session),
      kwhAfter: kwh,
      paiseBefore: before,
      paiseAfter: price.duePaise,
      revisionAfter: revisionOf(session.payment) + 1,
    };
    const updated = await a.model.findOneAndUpdate(
      filter(this.pinned(a, session)),
      { $set: { ...price.set, "payment.revision": entry.revisionAfter }, $inc: { "payment.corrections": 1 }, $push: { "payment.audit": entry } },
      { returnDocument: "after" },
    );
    if (!updated) throw await this.whyNot(a, session._id);
    await this.options.afterStep?.("correction_written", session._id.toString());

    await this.notificationsService
      .notify(
        session.userId.toString(),
        "Energy corrected",
        `${session.stationName} corrected the energy to ${kwh} kWh: you now owe ${rupees(price.duePaise)} (was ${rupees(before)}). Reason: ${reasonText}`,
      )
      .catch(() => undefined);
    return updated;
  }

  /* ---------------------------------------------------------------- an admin writes the payment off */

  /**
   * An admin closes a payment that cannot be collected. The driver is not charged for the energy. A booking's ₹30 fee, already
   * paid at booking, is still paid to the owner (commission applied once, by the payout the update below records and the
   * engine applies); a walk-in moves no money. Refused while a payment attempt holds the session.
   */
  async writeOff(kind: SessionKind, adminId: string, id: string, reason: string): Promise<PayableSession> {
    const a = this.adapter(kind);
    const reasonText = reason.trim();
    if (reasonText.length < WRITE_OFF_MIN_REASON) throw new AppError(STUCK_PAYMENT_MESSAGES.REASON_SHORT_WRITE_OFF, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const session = isId(id) ? await a.model.findOne(filter({ _id: id })) : null;
    if (!session) throw new AppError(a.notFoundMessage, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const refused = this.refusal(session, a);
    if (refused) throw refused;

    const now = this.now();
    const off = a.writeOffOf(session, now);
    const before = a.dueOf(session);
    const entry: IPaymentAudit = {
      at: now,
      action: "written_off",
      actorId: new ObjectId(adminId),
      actorRole: "admin",
      reason: reasonText,
      kwhBefore: a.kwhOf(session),
      paiseBefore: before,
      paiseAfter: 0,
      revisionAfter: revisionOf(session.payment) + 1,
    };
    const payout = off.payoutGrossPaise > 0 ? { state: "pending", grossPaise: off.payoutGrossPaise, attempts: 0, nextAttemptAt: new Date(now.getTime() + PAYOUT_RETRY_BASE_MS) } : undefined;
    const updated = await a.model.findOneAndUpdate(
      filter(this.pinned(a, session)),
      { $set: { ...off.set, "payment.state": "written_off", "payment.revision": entry.revisionAfter, ...(payout ? { payout } : {}) }, $push: { "payment.audit": entry } },
      { returnDocument: "after" },
    );
    if (!updated) throw await this.whyNot(a, session._id);
    await this.options.afterStep?.("write_off_written", session._id.toString());

    await this.notificationsService
      .notify(
        session.userId.toString(),
        "Payment closed",
        `Your ${session.stationName} session (${a.kwhOf(session)} kWh, ${rupees(before)}) was closed by EV Spot support. You have not been charged for the energy.`,
      )
      .catch(() => undefined);
    if (session.ownerId) {
      await this.notificationsService
        .notify(
          session.ownerId.toString(),
          "Payment written off",
          `The unpaid ${rupees(before)} for the session at ${session.stationName} was written off by EV Spot support.${payout ? ` Your booking fee of ${rupees(off.payoutGrossPaise)} is paid to you as usual.` : ""}`,
        )
        .catch(() => undefined);
    }
    // The owner's fee, from the payout recorded above. A failure here changes nothing: the sweep applies it.
    if (payout) await this.energyPaymentService.runPayout(kind, session._id.toString()).catch(() => undefined);
    return updated;
  }
}
