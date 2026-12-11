import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES, AUTH_MESSAGES, CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import type { IEvSpotBookingApi } from "../../evspot/evspot.api.js";
import { ACTION_CLAIM_LEASE_MS } from "../action.constants.js";
import { type ActionDTO, toActionDTO } from "../dtos/action.dto.js";
import { asBooking, type IActionDisplay, type IBookingAction } from "../models/pendingAction.model.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import { checkBooking, type ProposalReads } from "./bookingCheck.js";
import { classifyBookingError, FAILURE_TEXT } from "./bookingErrors.js";
import { type ReconcileService, requestKeyOf, resultOf } from "./reconcile.service.js";
import type { DriverSession as Driver } from "../../auth/session/DriverSession.js";

/** The only holder of createBooking. Nothing the language model can reach is given this. */
export type ApprovalApi = ProposalReads & Pick<IEvSpotBookingApi, "createBooking">;

export interface ApprovalResult {
  action: ActionDTO;
  /** The action had already succeeded: this is its stored result, and nothing was sent again. */
  replayed?: true;
  /** Another request is approving it right now: this is its current state. */
  inProgress?: true;
}

const notFound = (message: string = ACTION_MESSAGES.NOT_FOUND) => new AppError(message, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
const notPending = (message: string = ACTION_MESSAGES.NOT_PENDING) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.ACTION_NOT_PENDING);
const sessionExpired = () => new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);

/** The parts of the quote whose change means the driver would be approving something other than what they saw. */
const changed = (shown: IActionDisplay | undefined, now: IActionDisplay): boolean =>
  !shown || shown.chargerId !== now.chargerId || shown.bookingFeePaise !== now.bookingFeePaise || shown.tariffPaisePerKwh !== now.tariffPaisePerKwh || shown.energyKwh !== now.energyKwh;

/**
 * Approval and rejection of booking proposals. The driver's explicit approval (an HTTP call from the web app carrying the
 * proposal's params hash) is the only way a booking is ever created by this service:
 *   claim (atomic: this driver and conversation, still proposed, before its deadline, the exact params hash)
 *   -> revalidate with EV Spot (car, slot still listed, quote unchanged, wallet covers the fee)
 *   -> POST /bookings once, with the action id as EV Spot's idempotency key
 *   -> record the outcome, fenced by the claim.
 * Repeated or concurrent approvals never send twice: one claim wins, the others see the stored state. An outcome that is
 * not known is reconciled with EV Spot, never sent again as a new request.
 */
export class ApprovalService {
  constructor(
    private _actions: PendingActionRepository,
    private _conversations: ConversationRepository,
    private _evspot: ApprovalApi,
    private _reconciler: ReconcileService,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  async approve(driver: DriverSession, conversationId: string, actionId: string, paramsHash: string, requestId: string): Promise<ApprovalResult> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, conversationId, now))) throw notFound(CONVERSATION_MESSAGES.NOT_FOUND);
    await this._actions.expireDue(driver.userId, conversationId, now);
    await this._actions.recoverLostClaims(driver.userId, conversationId, now);

    // Booking actions only: a walk-in action is not this service's to claim (it is not found here), whatever its id and hash.
    const claim = await this._actions.claim(driver.userId, conversationId, actionId, paramsHash, requestId, now, ACTION_CLAIM_LEASE_MS, "booking");
    if (claim.kind === "claimed") return { action: toActionDTO(await this.execute(driver, claim.action, requestId)) };

    const a = claim.action;
    if (!a) throw notFound();
    switch (a.status) {
      case "succeeded":
        return { action: toActionDTO(a), replayed: true };
      case "approving":
        return { action: toActionDTO(a), inProgress: true };
      case "outcome_unknown":
        return { action: toActionDTO(await this.reconcile(driver, a, requestId)) };
      case "stale":
      case "failed_before_create":
        return { action: toActionDTO(a) };
      case "proposed":
        if (a.paramsHash !== paramsHash) throw new AppError(ACTION_MESSAGES.CHANGED, StatusCode.CONFLICT, ERROR_CODES.ACTION_CHANGED);
        throw notPending(); // its deadline passed between the expiry sweep and the claim
      default:
        throw notPending();
    }
  }

  /** Reconciles the conversation's unknown outcome, if any (on every read of the conversation). Never throws: a failure leaves it unknown. */
  async reconcileConversation(driver: Driver, conversationId: string, requestId?: string): Promise<void> {
    const live = await this._actions.findLive(driver.userId, conversationId);
    // A walk-in's unknown outcome is not reconciled with booking calls (that is the walk-in executor's, Phase 6d).
    if (live?.status !== "outcome_unknown" || live.kind !== "booking") return;
    await this.reconcile(driver, live, requestId).catch((e) =>
      this._logger.warn("Reconciliation failed; will retry on the next read", { requestId, actionId: requestKeyOf(live), err: (e as Error).message }),
    );
  }

  /**
   * Resolves an unknown outcome, as the driver. Never sends a new request: only the same key again, which EV Spot treats as
   * the same request.
   *  1. A booking listed under the key: succeeded.
   *  2. Within the approval deadline: the same keyed request again (EV Spot returns the booking if it was made, with no
   *     second fee, or makes it once). Made: succeeded. Still unclear: stays unknown.
   *  3. Otherwise EV Spot is asked to close the key. Only its `closed` answer (nothing made, and any later request with the
   *     key refused) records failed_before_create. `created` is the booking. Anything else stays unknown, for as long as it
   *     takes: an empty list or elapsed time is never taken as proof that nothing will be made.
   */
  async reconcile(driver: Driver, a: IBookingAction, requestId?: string): Promise<IBookingAction> {
    if (a.status !== "outcome_unknown") return a;
    const found = await this._reconciler.findBooking(driver, a, requestId);
    if (found) return await this._reconciler.succeeded(driver, a, found);

    let refusal: { code: string; message: string } | undefined;
    if (new Date(this._clock()) < a.expiresAt) {
      const p = a.params;
      try {
        const created = await this._evspot.createBooking(
          driver.credentials,
          { stationId: p.stationId, carId: p.carId, startsAt: p.startsAt, socCurrent: p.socCurrent, socTarget: p.socTarget, chargerIndex: p.chargerIndex, clientRequestId: requestKeyOf(a) },
          requestId,
        );
        return await this._reconciler.succeeded(driver, a, created.booking);
      } catch (e) {
        const f = classifyBookingError(e);
        if (!f) throw e;
        if (f.kind !== "refused") return a; // still unclear
        refusal = { code: f.code, message: f.message }; // refused, but an earlier attempt may still be running: ask EV Spot
      }
    }
    const closed = await this._reconciler.closeKey(driver, a, requestId);
    if (closed.outcome === "closed") return await this._reconciler.notCreated(driver, a, refusal);
    if (closed.outcome === "created") {
      const booking = closed.booking ?? (await this._reconciler.findBooking(driver, a, requestId));
      if (booking) return await this._reconciler.succeeded(driver, a, booking);
    }
    return a; // in_progress or unprovable: not known yet
  }

  /** proposed -> rejected. Repeating it returns the rejected action. Nothing is sent to EV Spot. */
  async reject(driver: DriverSession, conversationId: string, actionId: string): Promise<ActionDTO> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, conversationId, now))) throw notFound(CONVERSATION_MESSAGES.NOT_FOUND);
    await this._actions.expireDue(driver.userId, conversationId, now);
    const rejected = await this._actions.reject(driver.userId, conversationId, actionId, now, "booking");
    if (rejected) return toActionDTO(rejected);
    const a = await this._actions.findOwned(driver.userId, actionId);
    // Another kind's action is not found here, as another driver's or another conversation's is.
    if (!a || a.kind !== "booking" || String(a.conversationId) !== conversationId.toLowerCase()) throw notFound();
    throw notPending(ACTION_MESSAGES.NOT_REJECTABLE);
  }

  /** Runs a claimed approval to its outcome. Every write is fenced by the claim (requestId). */
  private async execute(driver: DriverSession, a: IBookingAction, requestId: string): Promise<IBookingAction> {
    const id = requestKeyOf(a);
    const finish = async (to: "succeeded" | "stale" | "failed_before_create" | "outcome_unknown", outcome: Parameters<PendingActionRepository["finish"]>[4]) =>
      asBooking((await this._actions.finish(driver.userId, id, requestId, to, outcome, new Date(this._clock()))) ?? (await this._actions.findOwned(driver.userId, id)) ?? a);
    const beforeCreate = (code: string, message?: string) => ({ failure: { stage: "before_create" as const, code, message: message ?? FAILURE_TEXT[code] ?? code } });

    // 1. Revalidate. Nothing has been sent yet, so every failure here is definitely before creation.
    let now: IActionDisplay;
    try {
      now = await checkBooking(this._evspot, driver, a.params, requestId, new Date(this._clock()));
    } catch (e) {
      if (e instanceof AppError) {
        if (e.code === ERROR_CODES.SLOT_UNAVAILABLE) return await finish("stale", beforeCreate("SLOT_UNAVAILABLE"));
        if (e.code === ERROR_CODES.NOT_FOUND) return await finish("stale", beforeCreate("DETAILS_CHANGED", e.message));
      }
      const f = classifyBookingError(e);
      if (f?.kind === "session_expired") {
        await this._actions.releaseClaim(driver.userId, id, requestId);
        throw sessionExpired();
      }
      if (f?.kind === "refused") return await finish("failed_before_create", beforeCreate(f.code, f.message));
      if (f?.kind === "unknown") return await finish("failed_before_create", beforeCreate("UPSTREAM_UNAVAILABLE"));
      // Unexpected (a bug or the database): nothing was sent, so the claim is given back and the error surfaces.
      await this._actions.releaseClaim(driver.userId, id, requestId).catch(() => null);
      throw e;
    }
    if (changed(a.display, now)) return await finish("stale", beforeCreate("DETAILS_CHANGED"));
    if ((now.walletBalancePaise ?? 0) < (now.bookingFeePaise ?? 0)) return await finish("failed_before_create", beforeCreate("INSUFFICIENT_BALANCE"));

    // 2. The one write, with the action id as EV Spot's idempotency key.
    const p = a.params;
    try {
      const created = await this._evspot.createBooking(
        driver.credentials,
        { stationId: p.stationId, carId: p.carId, startsAt: p.startsAt, socCurrent: p.socCurrent, socTarget: p.socTarget, chargerIndex: p.chargerIndex, clientRequestId: id },
        requestId,
      );
      this._logger.info("Booking approved and created", { requestId, actionId: id, bookingId: created.booking.id, replayed: created.replayed });
      return await finish("succeeded", { result: resultOf(created.booking) });
    } catch (e) {
      const f = classifyBookingError(e);
      if (f?.kind === "session_expired") {
        await this._actions.releaseClaim(driver.userId, id, requestId);
        throw sessionExpired();
      }
      if (f?.kind === "refused") return await finish("failed_before_create", beforeCreate(f.code, f.message));
      if (f?.kind === "unknown") {
        this._logger.warn("Booking outcome unknown; will reconcile", { requestId, actionId: id, code: f.code });
        return await finish("outcome_unknown", { failure: { stage: "after_unknown", code: f.code } });
      }
      // Unexpected after the request may have gone out: never give the claim back. The lease turns it into
      // outcome_unknown and it is reconciled.
      throw e;
    }
  }
}
