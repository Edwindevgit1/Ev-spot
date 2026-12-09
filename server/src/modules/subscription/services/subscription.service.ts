import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { SUBSCRIPTION_MESSAGES as M } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { AGREEMENT_VERSION, RENEW_WINDOW_DAYS } from "../constants/subscription.constants.js";
import type {
  IAdminOwnerSubscriptionDTO,
  ICommissionDTO,
  ICurrentSubscriptionDTO,
  IOwnerPlansDTO,
  IPaymentDTO,
  IPlanDTO,
  ISubscriptionDTO,
  ISubscriptionSummaryDTO,
  ISwitchRuleDTO,
} from "../dtos/subscription.dto.js";
import { toCommissionDTO, toPaymentDTO, toPlanDTO, toSubscriptionDTO } from "../mappers/subscription.mapper.js";
import type { IOwnerSubscription, ISubscriptionPayment, ISubscriptionPlan, PlanModel, SubscriptionStatus } from "../models/subscription.model.js";
import type { SubscriptionRepository } from "../repositories/subscription.repository.js";
import type { IPaymentGateway } from "./paymentGateway.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export type Notify = (userId: string, title: string, body: string) => Promise<void>;
export type FindOwner = (userId: string) => Promise<{ role?: string; ownerStatus?: string; blocked?: boolean } | null>;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, StatusCode.CONFLICT, code);

/** One calendar month later, clamped to the end of a shorter month (31 Jan becomes 28 Feb). */
export const addMonth = (from: Date): Date => {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
};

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
    /** Outside production an owner can complete or fail a payment from the app, with a real signature, without a hosted gateway. */
    private _testPayments: boolean,
  ) {}

  // ------------------------------------------------------------------ owner

  /** Moves fixed plans whose month ended to expired, and flags the ones about to. Cheap and indexed; runs on every read. */
  private async sync(): Promise<void> {
    const now = new Date();
    await this._repo.expireLapsedFixed(now);
    await this._repo.markRenewalDue(now, new Date(now.getTime() + RENEW_WINDOW_DAYS * DAY_MS));
  }

  /** The rules for moving to a model, given what the owner has now. */
  private switchRule(active: IOwnerSubscription | null, plan: ISubscriptionPlan | null, model: PlanModel): ISwitchRuleDTO {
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
    const nextRenewal = active?.planType === "fixed" ? (active.expiryDate ?? null) : null;
    return {
      active: active ? toSubscriptionDTO(active) : null,
      pending: pending ? toSubscriptionDTO(pending) : null,
      openPayment: openPayment ? toPaymentDTO(openPayment) : null,
      nextRenewalDate: nextRenewal ? nextRenewal.toISOString() : null,
      canRenew: !!nextRenewal && nextRenewal.getTime() - Date.now() <= RENEW_WINDOW_DAYS * DAY_MS,
      switching: { fixed: this.switchRule(active, planOf("fixed"), "fixed"), commission: this.switchRule(active, planOf("commission"), "commission") },
      testPaymentsEnabled: this._testPayments,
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

  /** Abandons the owner's pending selection and fails any payment still open on it. */
  private async endPending(ownerId: string, reason: string): Promise<void> {
    const pending = await this._repo.findByStatus(ownerId, "pending");
    if (!pending) return;
    const open = await this._repo.openPaymentFor(pending._id);
    if (open) await this._repo.settlePayment(open._id, { status: "failed", failureReason: reason });
    await this._repo.transition(pending._id, "pending", { status: "ended", endedAt: new Date(), endedReason: reason });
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
    if (active.expiryDate.getTime() - Date.now() > RENEW_WINDOW_DAYS * DAY_MS) throw conflict(M.RENEW_TOO_EARLY);
    return toPaymentDTO(await this.openOrCreatePayment(active, "renewal"));
  }

  private assertPaymentsReady(): void {
    if (!this._gateway.configured) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
  }

  private async openOrCreatePayment(sub: IOwnerSubscription, kind: "initial" | "renewal"): Promise<ISubscriptionPayment> {
    const open = await this._repo.openPaymentFor(sub._id);
    if (open) return open;
    // The amount is the owner's agreed snapshot, never something the client sends.
    const amountPaise = sub.pricing.monthlyAmountPaise!;
    const { orderId } = await this._gateway.createOrder(amountPaise, sub._id.toString());
    return await this._repo.createPayment({ ownerId: sub.ownerId, subscriptionId: sub._id, kind, amountPaise, status: "created", provider: this._gateway.provider, providerOrderId: orderId });
  }

  /** The checkout result, checked against its signature. Only a verified payment can activate anything. */
  async verifyPayment(ownerId: string, paymentId: string, providerPaymentId: string, signature: string): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    const payment = await this.ownedPayment(ownerId, paymentId);
    if (!this._gateway.verifyPayment(payment.providerOrderId, providerPaymentId, signature)) throw new AppError(M.INVALID_SIGNATURE, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_SIGNATURE);
    return await this.settle(payment, { outcome: "paid", providerPaymentId });
  }

  /** Test mode: completes or fails the payment, signing it exactly as a gateway would so it takes the same verified path. */
  async testPayment(ownerId: string, paymentId: string, outcome: "success" | "failure"): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    if (!this._testPayments) throw new AppError(M.TEST_PAYMENTS_OFF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    const payment = await this.ownedPayment(ownerId, paymentId);
    if (outcome === "failure") return await this.settle(payment, { outcome: "failed", reason: "Test payment failed" });
    const providerPaymentId = `pay_test_${payment._id.toString()}`;
    return await this.verifyPayment(ownerId, paymentId, providerPaymentId, this._gateway.sign(payment.providerOrderId, providerPaymentId));
  }

  private async ownedPayment(ownerId: string, paymentId: string): Promise<ISubscriptionPayment> {
    const payment = await this._repo.findPayment(paymentId);
    if (!payment || payment.ownerId.toString() !== ownerId) throw new AppError(M.PAYMENT_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return payment;
  }

  /** The gateway's server-to-server call. The body is only trusted after its signature checks out. */
  async handleWebhook(rawBody: Buffer | string, signature: string | undefined, event: { event?: string; orderId?: string; paymentId?: string; reason?: string }): Promise<void> {
    if (!signature || !this._gateway.verifyWebhook(rawBody, signature)) throw new AppError(M.WEBHOOK_BAD, StatusCode.UNAUTHORIZED, ERROR_CODES.INVALID_SIGNATURE);
    if (!event.orderId) return;
    const payment = await this._repo.findPaymentByOrder(event.orderId);
    if (!payment) return;
    if (event.event === "payment.captured" && event.paymentId) await this.settle(payment, { outcome: "paid", providerPaymentId: event.paymentId });
    else if (event.event === "payment.failed") await this.settle(payment, { outcome: "failed", reason: event.reason ?? "Payment failed" });
  }

  /**
   * Applies a payment result once. A payment already settled is returned as it is, so the checkout call and the webhook
   * can both arrive, in any order, and the month is only bought once.
   */
  private async settle(payment: ISubscriptionPayment, result: PaymentOutcome): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    const ownerId = payment.ownerId.toString();
    if (result.outcome === "failed") {
      const failed = await this._repo.settlePayment(payment._id, {
        status: "failed",
        failureReason: result.reason,
        ...(result.providerPaymentId ? { providerPaymentId: result.providerPaymentId } : {}),
      });
      return { payment: toPaymentDTO(failed ?? payment), subscription: null };
    }

    const sub = await this._repo.findById(payment.subscriptionId.toString());
    const now = new Date();
    let periodStart = now;
    if (payment.kind === "renewal" && sub?.expiryDate && sub.expiryDate > now) periodStart = sub.expiryDate;
    let settled: ISubscriptionPayment | null;
    try {
      settled = await this._repo.settlePayment(payment._id, { status: "paid", providerPaymentId: result.providerPaymentId, paidAt: now, periodStart, periodEnd: addMonth(periodStart) });
    } catch (e) {
      if (isDuplicateKey(e)) throw conflict(M.PAYMENT_ALREADY_USED);
      throw e;
    }
    if (!settled) {
      const current = sub && sub.status === "active" ? toSubscriptionDTO(sub) : null;
      return { payment: toPaymentDTO(payment), subscription: current };
    }
    if (!sub) return { payment: toPaymentDTO(settled), subscription: null };

    const periodEnd = settled.periodEnd!;
    let activated: IOwnerSubscription;
    if (payment.kind === "initial") {
      const previous = await this._repo.findByStatus(ownerId, "active");
      activated = await this.activate(ownerId, sub, previous, { startDate: periodStart, expiryDate: periodEnd, paymentStatus: "paid", renewalStatus: "scheduled" });
    } else {
      let extended = await this._repo.transition(sub._id, "active", { expiryDate: periodEnd, paymentStatus: "paid", renewalStatus: "scheduled" });
      // The month ran out while the payment was in flight. The owner has paid, so bring the same plan back, if nothing else took its place.
      if (!extended && sub.status !== "pending") {
        extended = await this._repo.reactivateExpired(sub._id, { startDate: now, expiryDate: addMonth(now), paymentStatus: "paid", renewalStatus: "scheduled" }).catch(() => null);
      }
      if (!extended) throw conflict(M.NOT_PENDING);
      activated = extended;
    }
    await this._notify(
      ownerId,
      M.NOTIFY_ACTIVE_TITLE,
      `Your fixed plan is paid until ${periodEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}.`,
    );
    return { payment: toPaymentDTO(settled), subscription: toSubscriptionDTO(activated) };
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

  async summary(): Promise<ISubscriptionSummaryDTO> {
    await this.sync();
    const [counts, revenue, commission, activeByModel] = await Promise.all([this._repo.statusCounts(), this._repo.paidTotals(), this._repo.commissionTotals(), this._repo.activeByModel()]);
    const n = (s: SubscriptionStatus) => counts[s] ?? 0;
    return {
      counts: { active: n("active"), pending: n("pending"), expired: n("expired"), ended: n("ended") },
      byModel: { fixed: activeByModel.fixed ?? 0, commission: activeByModel.commission ?? 0 },
      fixedRevenuePaise: revenue.totalPaise,
      fixedPaymentCount: revenue.count,
      commissionEarnedPaise: commission.commissionPaise,
      commissionGrossPaise: commission.grossPaise,
      commissionCount: commission.count,
    };
  }

  /** Every owner with their current (or latest) subscription. Owners who never chose a plan show none. */
  async owners(status?: SubscriptionStatus | "none"): Promise<IAdminOwnerSubscriptionDTO[]> {
    await this.sync();
    const owners = await this._repo.listOwners();
    const subs = await this._repo.currentForOwners(owners.map((o) => o._id));
    const byOwner = new Map(subs.map((s) => [s.ownerId.toString(), s]));
    const rows = owners.map((o) => {
      const sub = byOwner.get(o._id.toString());
      return { ownerId: o._id.toString(), name: o.name, email: o.email, blocked: !!o.blocked, ownerStatus: o.ownerStatus ?? null, subscription: sub ? toSubscriptionDTO(sub) : null };
    });
    if (!status) return rows;
    return rows.filter((r) => (status === "none" ? !r.subscription : r.subscription?.status === status));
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
