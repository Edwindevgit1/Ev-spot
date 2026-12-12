/*
 * Paying a fixed plan, from the owner's wallet or through the gateway, so that each plan month is bought once however often and
 * however it is paid for, and survives a crash anywhere.
 *
 * - The month is decided on the subscription: one update activates or extends it, only while that month is still due, and notes
 *   the payment there. Whichever payment gets there first wins; any other is refused there and its money returned, once.
 * - A wallet payment: the record (its reference is unique per owner, month and attempt), then the debit (one atomic wallet
 *   update with a marker keyed by the payment), then the plan, then revenue, then "paid".
 * - A gateway payment: the capture is saved on its record first, then the plan, revenue and "paid" in the same way. A capture
 *   that buys nothing is returned to the wallet while payments are simulated, and otherwise only recorded as owed.
 *
 * Every step can be repeated, and nothing is undone on an error: the record stays `created`, to be finished by the next request,
 * the gateway repeating its call, or the sweep. A wallet record that never took money is given up by first fencing its debit.
 */
import mongoose, { type Types } from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { SUBSCRIPTION_MESSAGES as M, WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { PAYMENT_LEASE_MS } from "../../payment/energyPayment.constants.js";
import type { WalletService } from "../../wallet/services/wallet.service.js";
import { gatewayRefundKey, planPaymentKey, planRefundKey, WALLET_PROVIDER, walletReference, type PaymentMode } from "../constants/subscription.constants.js";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPayment } from "../models/subscription.model.js";
import type { SubscriptionRepository } from "../repositories/subscription.repository.js";
import { addMonth } from "./addMonth.js";

type Kind = ISubscriptionPayment["kind"];
export type PaymentStep = "claimed" | "debited" | "history" | "applied" | "revenue" | "paid" | "returned";

const conflict = (message: string) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.SUBSCRIPTION_CONFLICT);
const short = () => new AppError(WALLET_MESSAGES.INSUFFICIENT, StatusCode.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
/** The part of a reference that names the month: "initial", or the expiry that a renewal adds to. */
export const periodOf = (kind: Kind, sub: IOwnerSubscription): string => (kind === "initial" ? "initial" : `renew-${sub.expiryDate?.getTime()}`);
export class WalletPlanPayments {
  constructor(
    private _repo: SubscriptionRepository,
    private _wallet: WalletService,
    private _notify: (ownerId: string, title: string, body: string) => Promise<void>,
    /** Called between the steps. For tests, which stop a payment there as a crash would. */
    private _step: (step: PaymentStep, paymentId: string) => Promise<void> = async () => undefined,
  ) {}

  /**
   * Whether the month this payment was made for can still be given. A renewal's month is gone once the expiry has moved, which
   * means it was bought some other way; the money is then returned, not spent on the month after.
   */
  private async stillDue(sub: IOwnerSubscription | null, payment: ISubscriptionPayment): Promise<boolean> {
    if (!sub) return false;
    if (payment.kind === "initial") return sub.status === "pending";
    if (sub.status !== "active" && sub.status !== "expired") return false;
    if (payment.provider === WALLET_PROVIDER) return payment.providerOrderId.startsWith(walletReference(sub.ownerId.toString(), sub._id.toString(), periodOf("renewal", sub)));
    if (payment.period) return payment.period === periodOf("renewal", sub);
    // A gateway order from before orders named their month: only if nothing else was bought on this plan since it was opened.
    if (sub.appliedPayments?.some((a) => a.at && a.at >= payment.createdAt)) return false;
    return !(await this._repo.paidSince(sub._id, payment.createdAt, payment._id));
  }

  /** Charges the month this plan is due, or finishes or returns the payment already made for it. */
  async pay(sub: IOwnerSubscription, kind: Kind, mode: { mode?: PaymentMode }): Promise<ISubscriptionPayment> {
    const prefix = walletReference(sub.ownerId.toString(), sub._id.toString(), periodOf(kind, sub));
    const attempts = await this._repo.walletAttempts(sub._id, prefix);
    // A failed attempt gave nothing and kept nothing, so the next one has its own number.
    const reference = attempts.find((a) => a.status !== "failed")?.providerOrderId ?? `${prefix}${attempts.length + 1}`;
    let payment = await this._repo.findPaymentByOrder(reference);
    if (!payment) {
      // Only so that an empty wallet leaves no record behind at every try. The debit itself decides.
      if ((await this._wallet.balanceOf(sub.ownerId.toString())) < sub.pricing.monthlyAmountPaise!) throw short();
      try {
        payment = await this._repo.createPayment({
          _id: new mongoose.Types.ObjectId(),
          ownerId: sub.ownerId,
          subscriptionId: sub._id,
          kind,
          amountPaise: sub.pricing.monthlyAmountPaise!,
          status: "created",
          provider: WALLET_PROVIDER,
          providerOrderId: reference,
          ...mode,
        });
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
        // Another request made it first: it is the same payment.
        payment = (await this._repo.findPaymentByOrder(reference))!;
      }
    }
    return await this.complete(payment._id);
  }

  /**
   * Finishes a wallet payment of this owner that took money and stopped before it was complete, whatever it was for. Null when
   * there is none. Done before the plan rules are asked again, because they may already reflect that payment. Captures waiting
   * on the gateway side are finished too, so that the wallet is not charged for a month already paid for; the rules then answer.
   */
  async resume(ownerId: string, wanted: (p: ISubscriptionPayment) => boolean): Promise<ISubscriptionPayment | null> {
    const unfinished = await this._repo.unfinishedPayments({ ownerId });
    for (const p of unfinished.filter((x) => x.provider !== WALLET_PROVIDER)) await this.drive(p._id);
    for (const p of unfinished.filter((x) => x.provider === WALLET_PROVIDER)) {
      if (wanted(p) && (await this._wallet.debitTaken(ownerId, planPaymentKey(p._id.toString())))) return await this.complete(p._id);
    }
    return null;
  }

  /**
   * Takes a capture the gateway reports, its signature, amount and currency already checked. It is saved before anything else,
   * then applied or returned, by the mode stored on the order. Null when the gateway payment id belongs to another record.
   */
  async capture(payment: ISubscriptionPayment, providerPaymentId: string): Promise<{ payment: ISubscriptionPayment; applied: boolean } | null> {
    if (!(await this._repo.claimGatewayPayment(providerPaymentId, payment._id))) return null;
    const captured = await this._repo.capturePayment(payment._id, providerPaymentId);
    if (!captured) {
      const current = (await this._repo.findPayment(payment._id.toString()))!;
      // The same capture again, or a second one on this record.
      if (current.providerPaymentId !== providerPaymentId) await this._repo.addExtraCapture(current._id, providerPaymentId);
    }
    await this.drive(payment._id);
    const after = (await this._repo.findPayment(payment._id.toString()))!;
    return { payment: after, applied: after.status === "paid" && after.providerPaymentId === providerPaymentId };
  }

  /** Drives a payment to its end and returns it paid. Throws what stopped it. */
  async complete(paymentId: Types.ObjectId): Promise<ISubscriptionPayment> {
    await this.drive(paymentId);
    const payment = (await this._repo.findPayment(paymentId.toString()))!;
    if (payment.status === "paid") return payment;
    if (payment.failureReason === WALLET_MESSAGES.INSUFFICIENT) throw short();
    throw conflict(payment.failureReason ?? M.PAYMENT_UNFINISHED);
  }

  /**
   * Finishes what earlier requests left behind: a payment that took money is completed (or the money returned), and one that
   * took none is given up. Safe beside live requests and beside itself. Only records older than the lease are looked at.
   */
  async recover(now: Date = new Date(), olderThanMs: number = PAYMENT_LEASE_MS): Promise<{ finished: number; failed: number }> {
    let finished = 0;
    let failed = 0;
    for (const p of await this._repo.unfinishedPayments({ before: new Date(now.getTime() - olderThanMs) })) {
      try {
        // Noted before the try, so that however it ends it goes behind those still waiting: none can keep them out.
        await this._repo.markRecoveryTried(p._id, now);
        await this.drive(p._id, true);
        finished++;
      } catch (e) {
        if (e instanceof AppError) finished++;
        else failed++;
      }
    }
    return { finished, failed };
  }

  private async drive(paymentId: Types.ObjectId, giveUpIfUntaken = false): Promise<void> {
    await this.returnExtras(paymentId);
    const id = paymentId.toString();
    let payment = await this._repo.findPayment(id);
    if (!payment || payment.status !== "created") return;
    if (payment.provider !== WALLET_PROVIDER) return await this.driveCapture(paymentId);
    const ownerId = payment.ownerId.toString();
    const key = planPaymentKey(id);
    // Noted before the record is read again: a worker that wakes long after the payment ended is refused by the wallet.
    const seen = await this._wallet.markerSeq(ownerId);
    payment = (await this._repo.findPayment(id))!;
    if (payment.status !== "created") return;
    await this._step("claimed", id);

    // The fence applies only while no money has moved, and after it none can.
    if (giveUpIfUntaken && (await this._wallet.fenceEnergyDebit(ownerId, key, 1))) return await this.fail(paymentId, M.PAYMENT_UNFINISHED);
    const sub = await this._repo.findById(payment.subscriptionId.toString());
    if (!(await this.stillDue(sub, payment)) && (await this._wallet.fenceEnergyDebit(ownerId, key, 1))) return await this.fail(paymentId, M.NOT_PENDING);

    let debit = await this._wallet.debitPlanOnce(ownerId, payment.amountPaise, key, seen);
    if (debit.status === "insufficient") {
      if (await this._wallet.fenceEnergyDebit(ownerId, key, 1)) return await this.fail(paymentId, WALLET_MESSAGES.INSUFFICIENT);
      // Another request took the money in the meantime.
      debit = await this._wallet.debitPlanOnce(ownerId, payment.amountPaise, key, seen);
    }
    if (debit.status === "insufficient" || debit.status === "fenced") {
      // Refused: the payment was finished or given up while we were on the way. The record says which.
      if ((await this._repo.findPayment(id))!.status !== "created") return;
      // Blocked, and the record never closed: whoever blocked it stopped there. It can never be charged, so close it now,
      // or every later request would come back to it.
      if (await this._wallet.debitBlocked(ownerId, key, 1)) return await this.fail(paymentId, M.PAYMENT_UNFINISHED);
      throw conflict(M.PAYMENT_UNFINISHED);
    }
    await this._step("debited", id);
    const { marker } = debit;
    await this._wallet.recordPlanDebit(ownerId, marker, key, payment.kind === "initial" ? M.WALLET_NOTE_INITIAL : M.WALLET_NOTE_RENEWAL);
    await this._step("history", id);

    const applied = await this.apply(payment);
    if (!applied) {
      // A plan that was ended to make way for this one has nothing to make way for.
      await this._repo.restoreEndedFor(payment.ownerId, payment._id);
      // The plan cannot take it any more. Returned once; if this attempt is too old to know, a later one does it.
      if ((await this._wallet.refundOnce(ownerId, marker.amountPaise, planRefundKey(id), undefined, M.WALLET_REFUND_NOTE, seen)) === null) return;
      await this.fail(paymentId, M.WALLET_REFUND_NOTE);
      await this._wallet.settleEnergyMarker(ownerId, key);
      await this._wallet.settleEnergyMarker(ownerId, planRefundKey(id));
      return;
    }
    await this._step("applied", id);
    await this.finish(payment, applied);
    await this._wallet.settleEnergyMarker(ownerId, key);
  }

  /** The gateway's money is already taken: apply it, or give it back. */
  private async driveCapture(paymentId: Types.ObjectId): Promise<void> {
    const id = paymentId.toString();
    const first = (await this._repo.findPayment(id))!;
    const ownerId = first.ownerId.toString();
    const seen = await this._wallet.markerSeq(ownerId);
    const payment = (await this._repo.findPayment(id))!;
    // Without a capture there is nothing to do: the order is still waiting.
    if (payment.status !== "created" || !payment.capturedAt) return;
    const applied = await this.apply(payment);
    if (applied) {
      await this._step("applied", id);
      return await this.finish(payment, applied);
    }
    await this._repo.restoreEndedFor(payment.ownerId, payment._id);
    if (payment.mode !== "simulated") {
      // Not money this platform may move by itself. It stays on record as owed, and the reconciliation report names it.
      await this._repo.settlePayment(paymentId, { status: "failed", failureReason: M.PAYMENT_REFUND_DUE });
      return;
    }
    const key = gatewayRefundKey(id);
    if ((await this._wallet.refundOnce(ownerId, payment.amountPaise, key, undefined, M.GATEWAY_REFUND_NOTE, seen)) === null) return;
    await this._step("returned", id);
    await this._repo.settlePayment(paymentId, { status: "failed", failureReason: M.PAYMENT_RETURNED, returnedAt: new Date() });
    await this._wallet.settleEnergyMarker(ownerId, key);
  }

  /** Returns, once each, further captures on a record. They never buy anything, whatever became of the record. */
  private async returnExtras(paymentId: Types.ObjectId): Promise<void> {
    const id = paymentId.toString();
    const first = await this._repo.findPayment(id);
    if (!first || first.mode !== "simulated" || !first.extraCaptures?.some((e) => !e.returnedAt)) return;
    const ownerId = first.ownerId.toString();
    const seen = await this._wallet.markerSeq(ownerId);
    const payment = (await this._repo.findPayment(id))!;
    for (const extra of payment.extraCaptures!.filter((e) => !e.returnedAt)) {
      const key = gatewayRefundKey(id, extra.providerPaymentId);
      if ((await this._wallet.refundOnce(ownerId, payment.amountPaise, key, undefined, M.GATEWAY_REFUND_NOTE, seen)) === null) return;
      await this._step("returned", id);
      await this._repo.markExtraReturned(paymentId, extra.providerPaymentId);
      await this._wallet.settleEnergyMarker(ownerId, key);
    }
  }

  /** Revenue, then "paid", for a payment the plan has taken. */
  private async finish(payment: ISubscriptionPayment, applied: IAppliedPayment): Promise<void> {
    const id = payment._id.toString();
    const paymentId = payment._id;
    const ownerId = payment.ownerId.toString();
    // Before "paid", so that a crash here leaves the payment to be finished. Once per payment, by its unique id.
    await this._repo.creditRevenue({
      paymentId: payment._id,
      ownerId: payment.ownerId,
      subscriptionId: payment.subscriptionId,
      kind: payment.kind,
      planType: "fixed",
      amountPaise: payment.amountPaise,
      ...(payment.mode ? { mode: payment.mode } : {}),
    });
    await this._step("revenue", id);
    const paid = await this._repo.settlePayment(paymentId, {
      status: "paid",
      providerPaymentId: payment.provider === WALLET_PROVIDER ? payment.providerOrderId : payment.providerPaymentId,
      paidAt: new Date(),
      periodStart: applied.periodStart,
      periodEnd: applied.periodEnd,
    });
    await this._step("paid", id);
    if (paid) {
      const until = applied.periodEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
      await this._notify(ownerId, M.NOTIFY_ACTIVE_TITLE, `Your fixed plan is paid until ${until}.`);
    }
  }

  private async fail(paymentId: Types.ObjectId, reason: string): Promise<void> {
    await this._repo.settlePayment(paymentId, { status: "failed", failureReason: reason });
  }

  /** Activates or extends the plan for this payment, once. Null when the plan refuses it, which is then final. */
  private async apply(payment: ISubscriptionPayment): Promise<IAppliedPayment | null> {
    const ownerId = payment.ownerId.toString();
    const same = (p: Types.ObjectId) => p.toString() === payment._id.toString();
    for (let attempt = 0; attempt < 3; attempt++) {
      const sub = await this._repo.findById(payment.subscriptionId.toString());
      if (!sub) return null;
      const done = sub.appliedPayments?.find((a) => same(a.paymentId));
      if (done) return done;
      if (sub.refusedPayments?.some(same)) return null;

      if (!(await this.stillDue(sub, payment))) {
        // Decided on the plan itself, so that no other worker can apply it after the money is returned.
        if (await this._repo.refusePayment(sub._id, payment._id)) return null;
        continue;
      }
      const now = new Date();
      // A renewal adds to the month that is running; anything else starts now.
      const start = payment.kind === "renewal" && sub.status === "active" && sub.expiryDate && sub.expiryDate > now ? sub.expiryDate : now;
      const entry = { paymentId: payment._id, periodStart: start, periodEnd: addMonth(start), at: now };
      const paidFor = { expiryDate: entry.periodEnd, paymentStatus: "paid", renewalStatus: "scheduled" };

      if (payment.kind === "initial" && sub.status === "pending") {
        const previous = await this._repo.findByStatus(ownerId, "active");
        const ended =
          previous && previous._id.toString() !== sub._id.toString()
            ? await this._repo.transition(previous._id, "active", { status: "ended", endedAt: now, endedReason: `Switched to the ${sub.planType} plan`, endedForPayment: payment._id })
            : null;
        if (await this._repo.applyPayment(sub._id, { status: "pending" }, { status: "active", startDate: start, ...paidFor }, entry)) return entry;
        if (ended) await this._repo.restoreActive(ended._id).catch(() => undefined);
        continue;
      }
      if (payment.kind === "renewal" && sub.status === "active") {
        if (await this._repo.applyPayment(sub._id, { status: "active", expiryDate: sub.expiryDate }, paidFor, entry)) return entry;
        continue;
      }
      // The month ran out while the payment was in flight. The owner has paid, so the same plan comes back, if nothing took its place.
      if (payment.kind === "renewal" && sub.status === "expired" && !(await this._repo.findByStatus(ownerId, "active"))) {
        if (await this._repo.applyPayment(sub._id, { status: "expired", expiryDate: sub.expiryDate }, { status: "active", startDate: start, ...paidFor }, entry)) return entry;
        continue;
      }
      // Decided on the plan itself, so that no other worker can apply it after the money is returned.
      if (await this._repo.refusePayment(sub._id, payment._id)) return null;
    }
    throw new Error(`The plan for payment ${payment._id.toString()} kept changing; it will be tried again.`);
  }
}
