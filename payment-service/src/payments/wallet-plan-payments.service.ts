/*
 * Paying a fixed plan, from the owner's wallet or through the gateway, so that each plan month is bought once however often and
 * however it is paid for, and survives a crash anywhere.
 *
 * - The month is decided on the subscription, by the subscription service: one update activates or extends it, only while that
 *   month is still due, and notes the payment there. Whichever payment gets there first wins; any other is refused there and its
 *   money returned here, once. With that service unreachable, nothing is decided: the payment stays `created` and is tried again.
 * - A wallet payment: the record (its reference is unique per owner, month and attempt), then the debit (one atomic wallet
 *   update with a marker keyed by the payment), then the plan, then revenue, then "paid".
 * - A gateway payment: the capture is saved on its record first, then the plan, revenue and "paid" in the same way. A capture
 *   that buys nothing is returned to the wallet while payments are simulated, and otherwise only recorded as owed.
 *
 * Every step can be repeated, and nothing is undone on an error: the record stays `created`, to be finished by the next request,
 * the gateway repeating its call, or the sweep. A wallet record that never took money is given up by first fencing its debit.
 */
import { HttpStatus, Injectable } from "@nestjs/common";
import { Types } from "mongoose";
import { type AppliedPayment, type PlanPaymentRef, type PlanSnapshot, SubscriptionClient } from "../clients/subscription/subscription.client";
import { WalletClient } from "../clients/wallet/wallet.client";
import { ERROR_CODES } from "../constants/error-codes";
import { PAYMENT_LEASE_MS } from "../constants/limits";
import { SUBSCRIPTION_MESSAGES as M, WALLET_MESSAGES } from "../constants/messages";
import { NotificationsService } from "../notifications/notifications.service";
import { AppError } from "../utils/app-error";
import { gatewayRefundKey, periodOf, planPaymentKey, planRefundKey, walletReference } from "./domain/payment-keys";
import type { PaymentMode } from "./domain/payment-mode";
import { type PaymentKind, type SubscriptionPayment, WALLET_PROVIDER } from "./domain/subscription-payment";
import { PaymentRepository } from "./infrastructure/persistence/payment.repository";

export type PaymentStep = "claimed" | "debited" | "history" | "applied" | "revenue" | "paid" | "returned";

const conflict = (message: string) => new AppError(message, HttpStatus.CONFLICT, ERROR_CODES.SUBSCRIPTION_CONFLICT);
const short = () => new AppError(WALLET_MESSAGES.INSUFFICIENT, HttpStatus.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;

@Injectable()
export class WalletPlanPaymentsService {
  constructor(
    private readonly paymentRepository: PaymentRepository,
    private readonly walletClient: WalletClient,
    /** The plans being paid for: the subscription service's. */
    private readonly subscriptionClient: SubscriptionClient,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** Called between the steps. Tests stop a payment there, as a crash would. */
  protected async step(_step: PaymentStep, _paymentId: string): Promise<void> {}

  /** What the subscription service needs to decide on the month of this payment. */
  private async planRef(payment: SubscriptionPayment): Promise<PlanPaymentRef> {
    const ref = { paymentId: payment._id, ownerId: payment.ownerId, subscriptionId: payment.subscriptionId, kind: payment.kind, createdAt: payment.createdAt };
    // A wallet payment names its month in its reference: wallet:<owner>:<subscription>:<period>:<attempt>.
    const period = payment.provider === WALLET_PROVIDER ? (payment.providerOrderId.split(":")[3] ?? "unknown") : payment.period;
    if (period) return { ...ref, period };
    // A gateway order from before orders named their month.
    return { ...ref, otherPaidSince: await this.paymentRepository.paidSince(payment.subscriptionId, payment.createdAt, payment._id) };
  }

  /** Charges the month this plan is due, or finishes or returns the payment already made for it. */
  async pay(sub: PlanSnapshot, kind: PaymentKind, mode: { mode?: PaymentMode }): Promise<SubscriptionPayment> {
    const prefix = walletReference(sub.ownerId.toString(), sub._id.toString(), periodOf(kind, sub));
    const attempts = await this.paymentRepository.walletAttempts(sub._id, prefix);
    // A failed attempt gave nothing and kept nothing, so the next one has its own number.
    const reference = attempts.find((a) => a.status !== "failed")?.providerOrderId ?? `${prefix}${attempts.length + 1}`;
    let payment = await this.paymentRepository.findPaymentByOrder(reference);
    if (!payment) {
      // Only so that an empty wallet leaves no record behind at every try. The debit itself decides.
      if ((await this.walletClient.balanceOf(sub.ownerId.toString())) < sub.pricing.monthlyAmountPaise!) throw short();
      try {
        payment = await this.paymentRepository.createPayment({
          _id: new Types.ObjectId(),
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
        payment = (await this.paymentRepository.findPaymentByOrder(reference))!;
      }
    }
    return await this.complete(payment._id);
  }

  /**
   * Finishes a wallet payment of this owner that took money and stopped before it was complete, whatever it was for. Null when
   * there is none. Done before the plan rules are asked again, because they may already reflect that payment. Captures waiting
   * on the gateway side are finished too, so that the wallet is not charged for a month already paid for; the rules then answer.
   */
  async resume(ownerId: string, wanted: (p: SubscriptionPayment) => boolean): Promise<SubscriptionPayment | null> {
    const unfinished = await this.paymentRepository.unfinishedPayments({ ownerId });
    for (const p of unfinished.filter((x) => x.provider !== WALLET_PROVIDER)) await this.drive(p._id);
    for (const p of unfinished.filter((x) => x.provider === WALLET_PROVIDER)) {
      if (wanted(p) && (await this.walletClient.debitTaken(ownerId, planPaymentKey(p._id.toString())))) return await this.complete(p._id);
    }
    return null;
  }

  /**
   * Takes a capture the gateway reports, its signature, amount and currency already checked. It is saved before anything else,
   * then applied or returned, by the mode stored on the order. Null when the gateway payment id belongs to another record.
   */
  async capture(payment: SubscriptionPayment, providerPaymentId: string): Promise<{ payment: SubscriptionPayment; applied: boolean } | null> {
    if (!(await this.paymentRepository.claimGatewayPayment(providerPaymentId, payment._id))) return null;
    const captured = await this.paymentRepository.capturePayment(payment._id, providerPaymentId);
    if (!captured) {
      const current = (await this.paymentRepository.findPayment(payment._id.toString()))!;
      // The same capture again, or a second one on this record.
      if (current.providerPaymentId !== providerPaymentId) await this.paymentRepository.addExtraCapture(current._id, providerPaymentId);
    }
    await this.drive(payment._id);
    const after = (await this.paymentRepository.findPayment(payment._id.toString()))!;
    return { payment: after, applied: after.status === "paid" && after.providerPaymentId === providerPaymentId };
  }

  /** Drives a payment to its end and returns it paid. Throws what stopped it. */
  async complete(paymentId: Types.ObjectId): Promise<SubscriptionPayment> {
    await this.drive(paymentId);
    const payment = (await this.paymentRepository.findPayment(paymentId.toString()))!;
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
    for (const p of await this.paymentRepository.unfinishedPayments({ before: new Date(now.getTime() - olderThanMs) })) {
      try {
        // Noted before the try, so that however it ends it goes behind those still waiting: none can keep them out.
        await this.paymentRepository.markRecoveryTried(p._id, now);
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
    let payment = await this.paymentRepository.findPayment(id);
    if (!payment || payment.status !== "created") return;
    if (payment.provider !== WALLET_PROVIDER) return await this.driveCapture(paymentId);
    const ownerId = payment.ownerId.toString();
    const key = planPaymentKey(id);
    // Noted before the record is read again: a worker that wakes long after the payment ended is refused by the wallet.
    const seen = await this.walletClient.markerSeq(ownerId);
    payment = (await this.paymentRepository.findPayment(id))!;
    if (payment.status !== "created") return;
    await this.step("claimed", id);

    // The fence applies only while no money has moved, and after it none can.
    if (giveUpIfUntaken && (await this.walletClient.fenceEnergyDebit(ownerId, key, 1))) return await this.fail(paymentId, M.PAYMENT_UNFINISHED);
    if (!(await this.subscriptionClient.stillDue(await this.planRef(payment))) && (await this.walletClient.fenceEnergyDebit(ownerId, key, 1))) return await this.fail(paymentId, M.NOT_PENDING);

    let debit = await this.walletClient.debitPlanOnce(ownerId, payment.amountPaise, key, seen);
    if (debit.status === "insufficient") {
      if (await this.walletClient.fenceEnergyDebit(ownerId, key, 1)) return await this.fail(paymentId, WALLET_MESSAGES.INSUFFICIENT);
      // Another request took the money in the meantime.
      debit = await this.walletClient.debitPlanOnce(ownerId, payment.amountPaise, key, seen);
    }
    if (debit.status === "insufficient" || debit.status === "fenced") {
      // Refused: the payment was finished or given up while we were on the way. The record says which.
      if ((await this.paymentRepository.findPayment(id))!.status !== "created") return;
      // Blocked, and the record never closed: whoever blocked it stopped there. It can never be charged, so close it now,
      // or every later request would come back to it.
      if (await this.walletClient.debitBlocked(ownerId, key, 1)) return await this.fail(paymentId, M.PAYMENT_UNFINISHED);
      throw conflict(M.PAYMENT_UNFINISHED);
    }
    await this.step("debited", id);
    const { marker } = debit;
    await this.walletClient.recordPlanDebit(ownerId, marker, key, payment.kind === "initial" ? M.WALLET_NOTE_INITIAL : M.WALLET_NOTE_RENEWAL);
    await this.step("history", id);

    const applied = await this.subscriptionClient.applyPayment(await this.planRef(payment));
    if (!applied) {
      // The plan cannot take it any more. Returned once; if this attempt is too old to know, a later one does it.
      if ((await this.walletClient.refundOnce(ownerId, marker.amountPaise, planRefundKey(id), undefined, M.WALLET_REFUND_NOTE, seen)) === null) return;
      await this.fail(paymentId, M.WALLET_REFUND_NOTE);
      await this.walletClient.settleEnergyMarker(ownerId, key);
      await this.walletClient.settleEnergyMarker(ownerId, planRefundKey(id));
      return;
    }
    await this.step("applied", id);
    await this.finish(payment, applied);
    await this.walletClient.settleEnergyMarker(ownerId, key);
  }

  /** The gateway's money is already taken: apply it, or give it back. */
  private async driveCapture(paymentId: Types.ObjectId): Promise<void> {
    const id = paymentId.toString();
    const first = (await this.paymentRepository.findPayment(id))!;
    const ownerId = first.ownerId.toString();
    const seen = await this.walletClient.markerSeq(ownerId);
    const payment = (await this.paymentRepository.findPayment(id))!;
    // Without a capture there is nothing to do: the order is still waiting.
    if (payment.status !== "created" || !payment.capturedAt) return;
    const applied = await this.subscriptionClient.applyPayment(await this.planRef(payment));
    if (applied) {
      await this.step("applied", id);
      return await this.finish(payment, applied);
    }
    if (payment.mode !== "simulated") {
      // Not money this platform may move by itself. It stays on record as owed, and the reconciliation report names it.
      await this.paymentRepository.settlePayment(paymentId, { status: "failed", failureReason: M.PAYMENT_REFUND_DUE });
      return;
    }
    const key = gatewayRefundKey(id);
    if ((await this.walletClient.refundOnce(ownerId, payment.amountPaise, key, undefined, M.GATEWAY_REFUND_NOTE, seen)) === null) return;
    await this.step("returned", id);
    await this.paymentRepository.settlePayment(paymentId, { status: "failed", failureReason: M.PAYMENT_RETURNED, returnedAt: new Date() });
    await this.walletClient.settleEnergyMarker(ownerId, key);
  }

  /** Returns, once each, further captures on a record. They never buy anything, whatever became of the record. */
  private async returnExtras(paymentId: Types.ObjectId): Promise<void> {
    const id = paymentId.toString();
    const first = await this.paymentRepository.findPayment(id);
    if (!first || first.mode !== "simulated" || !first.extraCaptures?.some((e) => !e.returnedAt)) return;
    const ownerId = first.ownerId.toString();
    const seen = await this.walletClient.markerSeq(ownerId);
    const payment = (await this.paymentRepository.findPayment(id))!;
    for (const extra of payment.extraCaptures!.filter((e) => !e.returnedAt)) {
      const key = gatewayRefundKey(id, extra.providerPaymentId);
      if ((await this.walletClient.refundOnce(ownerId, payment.amountPaise, key, undefined, M.GATEWAY_REFUND_NOTE, seen)) === null) return;
      await this.step("returned", id);
      await this.paymentRepository.markExtraReturned(paymentId, extra.providerPaymentId);
      await this.walletClient.settleEnergyMarker(ownerId, key);
    }
  }

  /** Revenue, then "paid", for a payment the plan has taken. */
  private async finish(payment: SubscriptionPayment, applied: AppliedPayment): Promise<void> {
    const id = payment._id.toString();
    const paymentId = payment._id;
    const ownerId = payment.ownerId.toString();
    // Before "paid", so that a crash here leaves the payment to be finished. Once per payment, by its unique id.
    await this.paymentRepository.creditRevenue({
      paymentId: payment._id,
      ownerId: payment.ownerId,
      subscriptionId: payment.subscriptionId,
      kind: payment.kind,
      planType: "fixed",
      amountPaise: payment.amountPaise,
      ...(payment.mode ? { mode: payment.mode } : {}),
    });
    await this.step("revenue", id);
    const paid = await this.paymentRepository.settlePayment(paymentId, {
      status: "paid",
      providerPaymentId: payment.provider === WALLET_PROVIDER ? payment.providerOrderId : payment.providerPaymentId,
      paidAt: new Date(),
      periodStart: applied.periodStart,
      periodEnd: applied.periodEnd,
    });
    await this.step("paid", id);
    if (paid) {
      const until = applied.periodEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
      await this.notificationsService.notify(ownerId, M.NOTIFY_ACTIVE_TITLE, `Your fixed plan is paid until ${until}.`);
    }
  }

  private async fail(paymentId: Types.ObjectId, reason: string): Promise<void> {
    await this.paymentRepository.settlePayment(paymentId, { status: "failed", failureReason: reason });
  }
}
