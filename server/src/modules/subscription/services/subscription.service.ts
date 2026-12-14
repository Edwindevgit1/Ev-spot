import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ADMIN_MESSAGES, SUBSCRIPTION_MESSAGES as M } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { AGREEMENT_VERSION, GATEWAY_CURRENCY, RENEW_WINDOW_DAYS, WALLET_PROVIDER, type CaptureReviewReason } from "../constants/subscription.constants.js";
import type {
  IAdminOwnerStandingDTO,
  IAdminOwnerSubscriptionDTO,
  ICommissionDTO,
  ICurrentSubscriptionDTO,
  IOwnerPlansDTO,
  IPaymentDTO,
  IPlanDTO,
  ISubscriptionDTO,
  IRevenueDTO,
  ISubscriptionSummaryDTO,
  ISwitchRuleDTO,
} from "../dtos/subscription.dto.js";
import { toCommissionDTO, toPaymentDTO, toPlanDTO, toSubscriptionDTO } from "../mappers/subscription.mapper.js";
import type { IOwnerSubscription, ISubscriptionPayment, ISubscriptionPlan, PlanModel, SubscriptionStatus } from "../models/subscription.model.js";
import type { SubscriptionRepository } from "../repositories/subscription.repository.js";
import type { IPaymentGateway } from "./paymentGateway.js";
import { addMonth } from "./addMonth.js";
import { periodOf, WalletPlanPayments } from "./walletPlanPayments.js";
import { accessFor, ownerHasLiveSubscription } from "./ownerAccess.js";
import type { WalletService } from "../../wallet/services/wallet.service.js";

/** The payment provider recorded for a plan paid from the owner's wallet. */

const DAY_MS = 24 * 60 * 60 * 1000;
export type Notify = (userId: string, title: string, body: string) => Promise<void>;
export type FindOwner = (userId: string) => Promise<{ role?: string; ownerStatus?: string; blocked?: boolean } | null>;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, StatusCode.CONFLICT, code);

export { addMonth };

/** What a gateway result led to. `awaitingConfirmation`: kept until the gateway's own report confirms the amount. */
export interface SettleResult {
  payment: IPaymentDTO;
  subscription: ISubscriptionDTO | null;
  awaitingConfirmation?: true;
}
export interface GatewayEvent {
  event?: string;
  orderId?: string;
  paymentId?: string;
  reason?: string;
  /** In paise, and its currency: what was captured. */
  amount?: unknown;
  currency?: unknown;
}

/** A plan can be chosen only when the admin enabled it and gave it a valid price. */
const isOffered = (p: ISubscriptionPlan | null): p is ISubscriptionPlan =>
  !!p && p.enabled && (p.planType === "fixed" ? (p.monthlyAmountPaise ?? 0) > 0 : (p.commissionPercent ?? 0) > 0 && (p.commissionPercent ?? 0) <= 100);

export interface PlanPricingInput {
  monthlyAmountPaise?: number;
  commissionPercent?: number;
  enabled?: boolean;
}

export type PaymentOutcome = { outcome: "paid"; providerPaymentId: string } | { outcome: "failed"; providerPaymentId?: string; reason: string };

export class SubscriptionService {
  constructor(
    private _repo: SubscriptionRepository,
    private _gateway: IPaymentGateway,
    private _notify: Notify,
    private _findOwner: FindOwner,
    /**
     * Payments are pretend money: an owner can complete or fail one from the app, with a real signature, without a hosted
     * gateway, and every payment and revenue line is stored as simulated.
     */
    private _simulated: boolean,
    /** Plans are paid from the owner's wallet; the money then goes to the platform's revenue. */
    wallet?: WalletService,
  ) {
    this.walletPayments = wallet ? new WalletPlanPayments(_repo, wallet, _notify) : undefined;
  }

  /** Charging and recovery of plans paid from the wallet. */
  readonly walletPayments: WalletPlanPayments | undefined;

  /** Stored on whatever is paid for while payments are simulated. It comes from configuration, never from a request. */
  private stamp(): { mode?: "simulated" } {
    return this._simulated ? { mode: "simulated" } : {};
  }

  /** A wallet payment is settled where the money is taken, so no gateway result may touch one. */
  private assertGatewayPayment(payment: ISubscriptionPayment): void {
    if (payment.provider !== this._gateway.provider) throw new AppError(M.NOT_GATEWAY_PAYMENT, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
  }

  // ------------------------------------------------------------------ owner

  /** Moves fixed plans whose month ended to expired, and flags the ones about to. Cheap and indexed; runs on every read. */
  private async sync(): Promise<void> {
    const now = new Date();
    await this._repo.expireLapsedFixed(now);
    await this._repo.markRenewalDue(now, new Date(now.getTime() + RENEW_WINDOW_DAYS * DAY_MS));
  }

  /** The rules for moving to a model, given what the owner has now. */
  private switchRule(active: IOwnerSubscription | null, plan: ISubscriptionPlan | null, model: PlanModel): ISwitchRuleDTO {
    if (active?.planType === model && active.cancelledAt) return { allowed: false, reason: M.CANCELLED_WAIT };
    if (active?.planType === model) return { allowed: false, reason: model === "fixed" ? "You are on this plan. Renew it when it is due." : M.ALREADY_ACTIVE };
    if (!isOffered(plan)) return { allowed: false, reason: M.PLAN_UNAVAILABLE };
    if (model === "commission" && active?.planType === "fixed" && active.expiryDate && active.expiryDate.getTime() > Date.now()) return { allowed: false, reason: M.SWITCH_BLOCKED };
    return { allowed: true };
  }

  async plans(ownerId: string): Promise<IOwnerPlansDTO> {
    const plans = await this._repo.ensurePlans();
    return { plans: plans.filter(isOffered).map(toPlanDTO), current: await this.current(ownerId) };
  }

  async current(ownerId: string): Promise<ICurrentSubscriptionDTO> {
    await this.sync();
    const [active, pending, plans] = await Promise.all([this._repo.findByStatus(ownerId, "active"), this._repo.findByStatus(ownerId, "pending"), this._repo.ensurePlans()]);
    const planOf = (m: PlanModel) => plans.find((p) => p.planType === m) ?? null;
    const target = pending ?? active;
    const openPayment = target ? await this._repo.openPaymentFor(target._id) : null;
    const nextRenewal = active?.planType === "fixed" && !active.cancelledAt ? (active.expiryDate ?? null) : null;
    return {
      access: accessFor(await ownerHasLiveSubscription(ownerId)),
      active: active ? toSubscriptionDTO(active) : null,
      pending: pending ? toSubscriptionDTO(pending) : null,
      openPayment: openPayment ? toPaymentDTO(openPayment) : null,
      nextRenewalDate: nextRenewal ? nextRenewal.toISOString() : null,
      canRenew: !!nextRenewal && nextRenewal.getTime() - Date.now() <= RENEW_WINDOW_DAYS * DAY_MS,
      switching: { fixed: this.switchRule(active, planOf("fixed"), "fixed"), commission: this.switchRule(active, planOf("commission"), "commission") },
      testPaymentsEnabled: this._simulated,
      paymentsConfigured: this._gateway.configured,
    };
  }

  async history(ownerId: string): Promise<{ subscriptions: ISubscriptionDTO[]; payments: IPaymentDTO[] }> {
    await this.sync();
    const [subs, payments] = await Promise.all([this._repo.listByOwner(ownerId), this._repo.listPayments({ ownerId })]);
    return { subscriptions: subs.map(toSubscriptionDTO), payments: payments.map((p) => toPaymentDTO(p)) };
  }

  async commissions(ownerId: string): Promise<{ commissions: ICommissionDTO[]; totals: { grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number } }> {
    const [rows, totals] = await Promise.all([this._repo.listCommissions({ ownerId }), this._repo.commissionTotals(ownerId)]);
    return { commissions: rows.map((c) => toCommissionDTO(c)), totals };
  }

  private async assertEligibleOwner(ownerId: string): Promise<void> {
    const owner = await this._findOwner(ownerId);
    if (!owner || owner.role !== "owner" || owner.ownerStatus !== "approved" || owner.blocked) throw new AppError(M.OWNER_NOT_ELIGIBLE, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }

  /** Records the owner's choice as pending. Nothing is active until the payment is verified or the terms are accepted. */
  async select(ownerId: string, model: PlanModel): Promise<ISubscriptionDTO> {
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    const plan = await this._repo.findPlan(model);
    if (!isOffered(plan)) throw new AppError(M.PLAN_UNAVAILABLE, StatusCode.BAD_REQUEST, ERROR_CODES.PLAN_UNAVAILABLE);
    const active = await this._repo.findByStatus(ownerId, "active");
    const rule = this.switchRule(active, plan, model);
    if (!rule.allowed) throw conflict(rule.reason ?? M.PLAN_UNAVAILABLE, active?.planType === model ? ERROR_CODES.SUBSCRIPTION_CONFLICT : ERROR_CODES.SWITCH_BLOCKED);

    await this.endPending(ownerId, "Replaced by a new selection");
    try {
      const created = await this._repo.create({
        ownerId: new mongoose.Types.ObjectId(ownerId),
        planType: model,
        status: "pending",
        pricing: { planVersion: plan.version, ...(model === "fixed" ? { monthlyAmountPaise: plan.monthlyAmountPaise! } : { commissionPercent: plan.commissionPercent! }) },
        paymentStatus: model === "fixed" ? "unpaid" : "not_required",
        renewalStatus: "not_applicable",
      });
      return toSubscriptionDTO(created);
    } catch (e) {
      if (isDuplicateKey(e)) throw conflict(M.NOT_PENDING);
      throw e;
    }
  }

  /**
   * Cancels what the owner has in flight. The active plan ends at once, for either model: the owner loses access straight
   * away and nothing is refunded, including the rest of a paid month. A pending selection is dropped. Then the owner can
   * choose either plan.
   */
  async cancel(ownerId: string): Promise<ICurrentSubscriptionDTO> {
    await this.sync();
    const [active, pending] = await Promise.all([this._repo.findByStatus(ownerId, "active"), this._repo.findByStatus(ownerId, "pending")]);
    if (!active && !pending) throw conflict(M.NOTHING_TO_CANCEL);

    if (active) {
      const ended = await this._repo.transition(active._id, "active", { status: "ended", endedAt: new Date(), endedReason: "Cancelled by the owner" });
      if (!ended) throw conflict(M.NOTHING_TO_CANCEL);
      await this._notify(ownerId, M.NOTIFY_CANCELLED_TITLE, active.planType === "fixed" ? M.NOTIFY_CANCELLED_BODY_FIXED : M.NOTIFY_CANCELLED_BODY_COMMISSION);
    }
    if (pending) await this.endPending(ownerId, "Cancelled by the owner");
    return await this.current(ownerId);
  }

  /** Abandons the owner's pending selection and fails any payment still open on it. */
  private async endPending(ownerId: string, reason: string): Promise<void> {
    const pending = await this._repo.findByStatus(ownerId, "pending");
    if (!pending) return;
    const open = await this._repo.openPayments(pending._id);
    // A wallet payment in flight may have taken money, so it is not simply marked failed.
    const inWallet = (p: ISubscriptionPayment) => !!this.walletPayments && p.provider === WALLET_PROVIDER && p.providerOrderId.startsWith("wallet:");
    for (const p of open.filter((x) => !inWallet(x) && !x.capturedAt)) await this._repo.failUncaptured(p._id, reason);
    await this._repo.transition(pending._id, "pending", { status: "ended", endedAt: new Date(), endedReason: reason });
    // Now that the selection is over: what was taken, by either route, is returned; what was not is given up. The sweep repeats a failure.
    for (const p of open.filter((x) => inWallet(x) || (x.capturedAt && this.walletPayments))) await this.walletPayments!.complete(p._id).catch(() => undefined);
  }

  /** The pending selection, still at the price the owner saw. Otherwise it is dropped and the owner must choose again. */
  private async loadPending(ownerId: string, subscriptionId: string, model: PlanModel): Promise<{ sub: IOwnerSubscription; plan: ISubscriptionPlan }> {
    const sub = await this._repo.findOwned(ownerId, subscriptionId);
    if (!sub) throw new AppError(M.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (sub.planType !== model) throw new AppError(M.WRONG_MODEL, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (sub.status !== "pending") throw conflict(M.NOT_PENDING);
    const plan = await this._repo.findPlan(model);
    if (!isOffered(plan)) throw new AppError(M.PLAN_UNAVAILABLE, StatusCode.BAD_REQUEST, ERROR_CODES.PLAN_UNAVAILABLE);
    if (plan.version !== sub.pricing.planVersion) {
      await this.endPending(ownerId, "Price changed before activation");
      throw conflict(M.PRICE_CHANGED, ERROR_CODES.PRICE_CHANGED);
    }
    return { sub, plan };
  }

  /** The owner accepted the commission terms. This is the only thing that activates a commission plan. */
  async acceptCommission(ownerId: string, subscriptionId: string, accepted: boolean): Promise<ISubscriptionDTO> {
    if (!accepted) throw new AppError(M.AGREEMENT_REQUIRED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { accept: M.AGREEMENT_REQUIRED });
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    const { sub } = await this.loadPending(ownerId, subscriptionId, "commission");
    const active = await this._repo.findByStatus(ownerId, "active");
    if (active?.planType === "fixed" && active.expiryDate && active.expiryDate.getTime() > Date.now()) throw conflict(M.SWITCH_BLOCKED, ERROR_CODES.SWITCH_BLOCKED);

    const now = new Date();
    const activated = await this.activate(ownerId, sub, active, {
      startDate: now,
      agreementAcceptedAt: now,
      agreementVersion: AGREEMENT_VERSION,
      renewalStatus: "not_applicable",
    });
    await this._notify(ownerId, M.NOTIFY_ACTIVE_TITLE, `Your commission plan is active: ${sub.pricing.commissionPercent}% of each paid charging transaction.`);
    return toSubscriptionDTO(activated);
  }

  /** Ends the owner's current plan (if any) and makes this one active. Puts the old plan back if the new one cannot be saved. */
  private async activate(ownerId: string, sub: IOwnerSubscription, previous: IOwnerSubscription | null, set: Record<string, unknown>): Promise<IOwnerSubscription> {
    const now = new Date();
    if (previous) await this._repo.transition(previous._id, "active", { status: "ended", endedAt: now, endedReason: `Switched to the ${sub.planType} plan` });
    try {
      const done = await this._repo.transition(sub._id, "pending", { status: "active", ...set });
      if (!done) throw conflict(M.NOT_PENDING);
      return done;
    } catch (e) {
      if (previous) await this._repo.restoreActive(previous._id).catch(() => undefined);
      if (isDuplicateKey(e)) throw conflict(M.NOT_PENDING);
      throw e;
    }
  }

  /** Pays the pending fixed selection from the owner's wallet. The plan activates at once. */
  async payFromWallet(ownerId: string, subscriptionId: string): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    const resumed = await this.wallet().resume(ownerId, (p) => p.subscriptionId.toString() === subscriptionId);
    if (resumed) return await this.paidResult(resumed);
    // A request that arrives as another completes the same selection is answered with that payment, not a second charge.
    const { sub } = await this.loadPending(ownerId, subscriptionId, "fixed");
    return await this.paidResult(await this.wallet().pay(sub, "initial", this.stamp()));
  }

  /** Pays the next month of the active fixed plan from the owner's wallet, at the price they agreed to. */
  async renewFromWallet(ownerId: string): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    // First: a renewal that stopped half way may already have moved the expiry that the rules below read.
    const resumed = await this.wallet().resume(ownerId, (p) => p.kind === "renewal");
    if (resumed) return await this.paidResult(resumed);
    const active = await this._repo.findByStatus(ownerId, "active");
    if (!active || active.planType !== "fixed" || !active.expiryDate) throw conflict(M.RENEW_NOT_ACTIVE);
    if (active.cancelledAt) throw conflict(M.RENEW_CANCELLED);
    if (active.expiryDate.getTime() - Date.now() > RENEW_WINDOW_DAYS * DAY_MS) throw conflict(M.RENEW_TOO_EARLY);
    return await this.paidResult(await this.wallet().pay(active, "renewal", this.stamp()));
  }

  private wallet(): WalletPlanPayments {
    if (!this.walletPayments) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
    return this.walletPayments;
  }

  private async paidResult(payment: ISubscriptionPayment): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    const sub = await this._repo.findById(payment.subscriptionId.toString());
    return { payment: toPaymentDTO(payment), subscription: sub ? toSubscriptionDTO(sub) : null };
  }

  /** Starts (or returns the open) payment for a pending fixed selection. */
  async startPayment(ownerId: string, subscriptionId: string): Promise<IPaymentDTO> {
    await this.assertEligibleOwner(ownerId);
    this.assertPaymentsReady();
    await this.sync();
    const { sub } = await this.loadPending(ownerId, subscriptionId, "fixed");
    return toPaymentDTO(await this.openOrCreatePayment(sub, "initial"));
  }

  /** The owner pays for the next month of an active fixed plan, at the price they agreed to. */
  async renew(ownerId: string): Promise<IPaymentDTO> {
    await this.assertEligibleOwner(ownerId);
    this.assertPaymentsReady();
    await this.sync();
    const active = await this._repo.findByStatus(ownerId, "active");
    if (!active || active.planType !== "fixed" || !active.expiryDate) throw conflict(M.RENEW_NOT_ACTIVE);
    if (active.cancelledAt) throw conflict(M.RENEW_CANCELLED);
    if (active.expiryDate.getTime() - Date.now() > RENEW_WINDOW_DAYS * DAY_MS) throw conflict(M.RENEW_TOO_EARLY);
    return toPaymentDTO(await this.openOrCreatePayment(active, "renewal"));
  }

  private assertPaymentsReady(): void {
    if (!this._gateway.configured) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
  }

  private async openOrCreatePayment(sub: IOwnerSubscription, kind: "initial" | "renewal"): Promise<ISubscriptionPayment> {
    const period = periodOf(kind, sub);
    const open = await this._repo.openPaymentFor(sub._id, period);
    // A wallet payment left unsettled is not one the gateway can finish.
    if (open && open.provider === this._gateway.provider) return open;
    // The amount is the owner's agreed snapshot, never something the client sends.
    const amountPaise = sub.pricing.monthlyAmountPaise!;
    const { orderId } = await this._gateway.createOrder(amountPaise, sub._id.toString());
    return await this._repo.createPayment({
      ownerId: sub.ownerId,
      subscriptionId: sub._id,
      kind,
      amountPaise,
      status: "created",
      provider: this._gateway.provider,
      providerOrderId: orderId,
      period,
      currency: GATEWAY_CURRENCY,
      ...this.stamp(),
    });
  }

  /**
   * The checkout result, checked against its signature. The signature covers the order and the payment but no amount, so
   * nothing is applied from it: the capture is kept until the gateway's own report, which carries the amount. If that report
   * came first, this answers with what became of the payment.
   */
  async verifyPayment(ownerId: string, paymentId: string, providerPaymentId: string, signature: string): Promise<SettleResult> {
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (!this._gateway.verifyPayment(payment.providerOrderId, providerPaymentId, signature)) throw new AppError(M.INVALID_SIGNATURE, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_SIGNATURE);
    const captured =
      (payment.providerPaymentId === providerPaymentId && (!!payment.capturedAt || payment.status === "paid")) || !!payment.extraCaptures?.some((e) => e.providerPaymentId === providerPaymentId);
    if (captured) return await this.settle(payment, { outcome: "paid", providerPaymentId });
    if (await this._repo.findPaymentByProviderId(providerPaymentId)) throw conflict(M.PAYMENT_ALREADY_USED);
    await this._repo.noteCapture({ orderId: payment.providerOrderId, providerPaymentId, reason: "awaiting_amount", paymentId: payment._id, ownerId: payment.ownerId });
    return { payment: toPaymentDTO(payment), subscription: null, awaitingConfirmation: true };
  }

  /**
   * Test mode: completes or fails the payment as a gateway would, for the amount of the order. Only for orders that were opened
   * as simulated, whatever the configuration says now.
   */
  async testPayment(ownerId: string, paymentId: string, outcome: "success" | "failure"): Promise<SettleResult> {
    if (!this._simulated) throw new AppError(M.TEST_PAYMENTS_OFF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (payment.mode !== "simulated") throw new AppError(M.TEST_PAYMENTS_OFF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (outcome === "failure") return await this.settle(payment, { outcome: "failed", reason: "Test payment failed" });
    return await this.settle(payment, { outcome: "paid", providerPaymentId: `pay_test_${payment._id.toString()}` });
  }

  private async ownedPayment(ownerId: string, paymentId: string): Promise<ISubscriptionPayment> {
    const payment = await this._repo.findPayment(paymentId);
    if (!payment || payment.ownerId.toString() !== ownerId) throw new AppError(M.PAYMENT_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return payment;
  }

  /**
   * The gateway's server-to-server call. The body is only trusted after its signature checks out. A reported capture is never
   * answered with success until it is applied, returned, or saved for review.
   */
  async handleWebhook(rawBody: Buffer | string, signature: string | undefined, event: GatewayEvent): Promise<void> {
    if (!signature || !this._gateway.verifyWebhook(rawBody, signature)) throw new AppError(M.WEBHOOK_BAD, StatusCode.UNAUTHORIZED, ERROR_CODES.INVALID_SIGNATURE);
    if (event.event === "payment.captured") return await this.captureReported(event);
    if (event.event !== "payment.failed" || !event.orderId) return;
    const payment = await this._repo.findPaymentByOrder(String(event.orderId));
    if (!payment) return;
    this.assertGatewayPayment(payment);
    await this.settle(payment, { outcome: "failed", reason: event.reason ?? "Payment failed" });
  }

  private async captureReported(event: GatewayEvent): Promise<void> {
    const orderId = typeof event.orderId === "string" ? event.orderId : "";
    const providerPaymentId = typeof event.paymentId === "string" ? event.paymentId : "";
    const amountPaise = typeof event.amount === "number" ? event.amount : undefined;
    const currency = typeof event.currency === "string" ? event.currency.slice(0, 10) : undefined;
    const payment = orderId ? await this._repo.findPaymentByOrder(orderId) : null;
    const keep = async (reason: CaptureReviewReason): Promise<void> => {
      await this._repo.noteCapture({
        orderId,
        providerPaymentId,
        reason,
        ...(payment ? { paymentId: payment._id, ownerId: payment.ownerId } : {}),
        ...(amountPaise === undefined ? {} : { amountPaise }),
        ...(currency === undefined ? {} : { currency }),
      });
    };
    if (!orderId || !providerPaymentId) return await keep("incomplete");
    if (!payment) return await keep("unknown_order");
    if (payment.provider !== this._gateway.provider) {
      await keep("not_a_gateway_order");
      return this.assertGatewayPayment(payment);
    }
    if (amountPaise === undefined || currency === undefined) return await keep("amount_missing");
    if (amountPaise !== payment.amountPaise) return await keep("amount_mismatch");
    if (currency !== (payment.currency ?? GATEWAY_CURRENCY)) return await keep("currency_mismatch");
    try {
      await this.settle(payment, { outcome: "paid", providerPaymentId });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.code === ERROR_CODES.PAYMENT_ID_USED) return await keep("payment_id_used");
      // Returned, or recorded as owed: dealt with.
      if (e.code !== ERROR_CODES.PAYMENT_NOT_APPLIED) throw e;
    }
  }

  /**
   * Applies a payment result. A capture is saved and then either buys the month its order was opened for or is returned, once
   * (see WalletPlanPayments). The checkout call and the webhook can both arrive, in any order, any number of times.
   */
  private async settle(payment: ISubscriptionPayment, result: PaymentOutcome): Promise<SettleResult> {
    if (result.outcome === "failed") {
      // Never over a capture: a failure reported for an order whose money was taken changes nothing.
      const failed = await this._repo.failUncaptured(payment._id, result.reason);
      return { payment: toPaymentDTO(failed ?? (await this._repo.findPayment(payment._id.toString())) ?? payment), subscription: null };
    }

    const used = () => conflict(M.PAYMENT_ALREADY_USED, ERROR_CODES.PAYMENT_ID_USED);
    let outcome: { payment: ISubscriptionPayment; applied: boolean } | null;
    try {
      outcome = await this.wallet().capture(payment, result.providerPaymentId);
    } catch (e) {
      // One gateway payment id belongs to one order.
      if (isDuplicateKey(e)) throw used();
      throw e;
    }
    if (!outcome) throw used();
    if (outcome.applied) return await this.paidResult(outcome.payment);
    // The capture is on record. It bought nothing: say what became of the money.
    const simulated = outcome.payment.mode === "simulated";
    throw conflict(simulated ? M.PAYMENT_RETURNED : M.PAYMENT_REFUND_DUE, ERROR_CODES.PAYMENT_NOT_APPLIED);
  }

  // ------------------------------------------------------------------ admin

  async adminPlans(): Promise<IPlanDTO[]> {
    return (await this._repo.ensurePlans()).map(toPlanDTO);
  }

  /** Sets the price, and optionally switches the plan on or off. A plan can only be on with a valid price. */
  async updatePlan(adminId: string, model: PlanModel, input: PlanPricingInput): Promise<IPlanDTO> {
    await this._repo.ensurePlans();
    const plan = (await this._repo.findPlan(model))!;
    const set: Record<string, unknown> = { updatedBy: adminId };
    let priceChanged = false;

    if (input.monthlyAmountPaise !== undefined) {
      if (model !== "fixed") throw new AppError(M.FIELD_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { monthlyAmountRupees: M.FIELD_MISMATCH });
      set.monthlyAmountPaise = input.monthlyAmountPaise;
      priceChanged = input.monthlyAmountPaise !== plan.monthlyAmountPaise;
    }
    if (input.commissionPercent !== undefined) {
      if (model !== "commission") throw new AppError(M.FIELD_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { commissionPercent: M.FIELD_MISMATCH });
      set.commissionPercent = input.commissionPercent;
      priceChanged = input.commissionPercent !== plan.commissionPercent;
    }
    if (input.enabled !== undefined) set.enabled = input.enabled;

    const hasPrice = model === "fixed" ? (set.monthlyAmountPaise ?? plan.monthlyAmountPaise) !== undefined : (set.commissionPercent ?? plan.commissionPercent) !== undefined;
    if ((input.enabled ?? plan.enabled) && !hasPrice) throw new AppError(M.PLAN_NEEDS_PRICE, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { enabled: M.PLAN_NEEDS_PRICE });

    const saved = await this._repo.savePlan(model, set, priceChanged);
    return toPlanDTO(saved!);
  }

  /** The platform's revenue wallet: real money collected, with pretend and unclassified money kept apart from it. */
  async revenue(): Promise<IRevenueDTO> {
    const [entries, totals, missing] = await Promise.all([this._repo.listRevenueEntries(100), this._repo.revenueTotals(), this._repo.paidWithoutRevenue()]);
    const names = await this._repo.userNames([...entries, ...missing.payments].map((e) => e.ownerId));
    return {
      balancePaise: totals.live.totalPaise,
      count: totals.live.count,
      simulated: totals.simulated,
      unclassified: totals.unclassified,
      entries: entries.map((e) => {
        const who = names.get(e.ownerId.toString());
        return {
          id: e._id.toString(),
          paymentId: e.paymentId.toString(),
          ownerId: e.ownerId.toString(),
          ownerName: who?.name ?? null,
          ownerEmail: who?.email ?? null,
          planType: e.planType,
          kind: e.kind,
          amountPaise: e.amountPaise,
          mode: e.mode ?? null,
          createdAt: e.createdAt.toISOString(),
        };
      }),
      missing: {
        totalPaise: missing.totalPaise,
        count: missing.count,
        payments: missing.payments.map((p) => ({
          paymentId: p._id.toString(),
          ownerId: p.ownerId.toString(),
          ownerName: names.get(p.ownerId.toString())?.name ?? null,
          kind: p.kind,
          amountPaise: p.amountPaise,
          mode: p.mode ?? null,
          paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        })),
      },
    };
  }

  async summary(): Promise<ISubscriptionSummaryDTO> {
    await this.sync();
    const [counts, revenue, commission, activeByModel, cancelled] = await Promise.all([
      this._repo.statusCounts(),
      this._repo.revenueTotals(),
      this._repo.commissionTotalsByMode(),
      this._repo.activeByModel(),
      this._repo.cancelledRunningCount(),
    ]);
    const n = (s: SubscriptionStatus) => counts[s] ?? 0;
    return {
      // A cancelled fixed plan is still status "active" until its month ends. It is shown as cancelled, not active.
      counts: { active: n("active") - cancelled, pending: n("pending"), expired: n("expired"), ended: n("ended"), cancelled },
      byModel: { fixed: activeByModel.fixed ?? 0, commission: activeByModel.commission ?? 0 },
      fixedRevenuePaise: revenue.live.totalPaise,
      fixedPaymentCount: revenue.live.count,
      simulatedRevenuePaise: revenue.simulated.totalPaise,
      unclassifiedRevenuePaise: revenue.unclassified.totalPaise,
      commissionEarnedPaise: commission.live.commissionPaise,
      commissionGrossPaise: commission.live.grossPaise,
      commissionCount: commission.live.count,
      simulatedCommissionPaise: commission.simulated.commissionPaise,
      unclassifiedCommissionPaise: commission.unclassified.commissionPaise,
    };
  }

  /** Every owner with their current (or latest) subscription. Owners who never chose a plan show none. */
  /** One owner's standing for the admin's station review: approval, account block, plan and whether they can operate now. */
  async ownerStanding(ownerId: string): Promise<IAdminOwnerStandingDTO> {
    await this.sync();
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this._findOwner(ownerId) : null;
    if (!owner || owner.role !== "owner") throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const [sub] = await this._repo.currentForOwners([new mongoose.Types.ObjectId(ownerId)]);
    return {
      ownerId,
      ownerStatus: owner.ownerStatus ?? null,
      blocked: !!owner.blocked,
      subscription: sub ? toSubscriptionDTO(sub) : null,
      access: accessFor(await ownerHasLiveSubscription(ownerId)),
    };
  }

  async owners(status?: SubscriptionStatus | "none" | "cancelled"): Promise<IAdminOwnerSubscriptionDTO[]> {
    await this.sync();
    const owners = await this._repo.listOwners();
    const subs = await this._repo.currentForOwners(owners.map((o) => o._id));
    const byOwner = new Map(subs.map((s) => [s.ownerId.toString(), s]));
    const rows = owners.map((o) => {
      const sub = byOwner.get(o._id.toString());
      return { ownerId: o._id.toString(), name: o.name, email: o.email, blocked: !!o.blocked, ownerStatus: o.ownerStatus ?? null, subscription: sub ? toSubscriptionDTO(sub) : null };
    });
    if (!status) return rows;
    const shown = (r: (typeof rows)[number]) => (r.subscription?.status === "active" && r.subscription.cancelledAt ? "cancelled" : r.subscription?.status);
    return rows.filter((r) => (status === "none" ? !r.subscription : shown(r) === status));
  }

  async adminPayments(): Promise<IPaymentDTO[]> {
    const rows = await this._repo.listPayments({});
    const names = await this._repo.userNames(rows.map((r) => r.ownerId));
    return rows.map((r) => toPaymentDTO(r, names.get(r.ownerId.toString())));
  }

  async adminCommissions(): Promise<ICommissionDTO[]> {
    const rows = await this._repo.listCommissions({});
    const names = await this._repo.userNames(rows.map((r) => r.ownerId));
    return rows.map((r) => toCommissionDTO(r, names.get(r.ownerId.toString())));
  }
}
