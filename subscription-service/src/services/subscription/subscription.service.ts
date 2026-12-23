import type { Types } from "mongoose";
import mongoose from "mongoose";
import { ERROR_CODES } from "../../constants/errorCodes";
import { ADMIN_MESSAGES, SUBSCRIPTION_MESSAGES as M } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AGREEMENT_VERSION, RENEW_WINDOW_DAYS, type PlanModel, type SubscriptionStatus } from "../../constants/subscription.constants";
import { AppError } from "../../errors/AppError";
import type {
  IAdminOwnerStandingDTO,
  IAdminOwnerSubscriptionDTO,
  ICurrentSubscriptionDTO,
  IOwnerPlansDTO,
  IPaymentDTO,
  IPlanDTO,
  ISubscriptionDTO,
  ISubscriptionSummaryDTO,
  ISwitchRuleDTO,
} from "../../dtos/subscription.dto";
import type { IOwnerDirectory } from "../../interfaces/service/clients/IOwnerDirectory";
import type { IPaymentView, IPlanPayments } from "../../interfaces/service/clients/IPlanPayments";
import { toPlanDTO, toSubscriptionDTO } from "../../mappers/subscription.mapper";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPlan } from "../../models/subscription.model";
import type { SubscriptionRepository } from "../../repositories/subscription.repository";
import { Logger } from "../../utils/logger";
import { accessFor, ownerHasLiveSubscription } from "./ownerAccess";

const DAY_MS = 24 * 60 * 60 * 1000;
export type Notify = (userId: string, title: string, body: string) => Promise<void>;

/** A subscription as the payment service needs it to charge for a month of it. */
export interface IPlanSnapshot {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  planType: PlanModel;
  status: SubscriptionStatus;
  expiryDate?: Date;
  pricing: { monthlyAmountPaise?: number };
}

/** What shows which payments a plan took: for the payment service's recovery of missing revenue lines. */
export interface IPlanRecords {
  planType: PlanModel;
  startDate?: Date;
  expiryDate?: Date;
  appliedPayments?: IAppliedPayment[];
  refusedPayments?: Types.ObjectId[];
}

const snapshot = (s: IOwnerSubscription): IPlanSnapshot => ({
  _id: s._id as Types.ObjectId,
  ownerId: s.ownerId,
  planType: s.planType,
  status: s.status,
  ...(s.expiryDate ? { expiryDate: s.expiryDate } : {}),
  pricing: { monthlyAmountPaise: s.pricing.monthlyAmountPaise },
});

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, StatusCode.CONFLICT, code);

/** A plan can be chosen only when the admin enabled it and gave it a valid price. */
const isOffered = (p: ISubscriptionPlan | null): p is ISubscriptionPlan =>
  !!p && p.enabled && (p.planType === "fixed" ? (p.monthlyAmountPaise ?? 0) > 0 : (p.commissionPercent ?? 0) > 0 && (p.commissionPercent ?? 0) <= 100);

export interface PlanPricingInput {
  monthlyAmountPaise?: number;
  commissionPercent?: number;
  enabled?: boolean;
}

export class SubscriptionService {
  constructor(
    private _repo: SubscriptionRepository,
    private _notify: Notify,
    /** Who owners are: the user service knows. */
    private _owners: IOwnerDirectory,
    /** Plan payments and their money: the payment service's. */
    private _payments: IPlanPayments,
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
    const money = await this.paymentView(target?._id?.toString() ?? null);
    const nextRenewal = active?.planType === "fixed" && !active.cancelledAt ? (active.expiryDate ?? null) : null;
    return {
      access: accessFor(await ownerHasLiveSubscription(ownerId)),
      active: active ? toSubscriptionDTO(active) : null,
      pending: pending ? toSubscriptionDTO(pending) : null,
      openPayment: money.openPayment,
      nextRenewalDate: nextRenewal ? nextRenewal.toISOString() : null,
      canRenew: !!nextRenewal && nextRenewal.getTime() - Date.now() <= RENEW_WINDOW_DAYS * DAY_MS,
      switching: { fixed: this.switchRule(active, planOf("fixed"), "fixed"), commission: this.switchRule(active, planOf("commission"), "commission") },
      testPaymentsEnabled: money.testPaymentsEnabled,
      paymentsConfigured: money.paymentsConfigured,
    };
  }

  /**
   * The plan itself does not depend on payments: with the payment service down, an owner still sees their plan and can cancel
   * it, with nothing offered to pay.
   */
  private async paymentView(subscriptionId: string | null): Promise<IPaymentView> {
    try {
      return await this._payments.view(subscriptionId);
    } catch (e) {
      Logger.warn("Could not ask the payment service about a plan", { reason: (e as Error).message });
      return { openPayment: null, testPaymentsEnabled: false, paymentsConfigured: false };
    }
  }

  async history(ownerId: string): Promise<{ subscriptions: ISubscriptionDTO[]; payments: IPaymentDTO[] }> {
    await this.sync();
    const [subs, payments] = await Promise.all([this._repo.listByOwner(ownerId), this._payments.list(ownerId)]);
    return { subscriptions: subs.map(toSubscriptionDTO), payments };
  }

  private async assertEligibleOwner(ownerId: string): Promise<void> {
    const owner = await this._owners.find(ownerId);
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

  /**
   * Abandons the owner's pending selection and has the payment service give up what is open on it. The selection is over
   * first: from then on no payment can activate it, whether or not the payment service hears of this now. One it does not
   * hear of is settled by its sweep, or when the gateway reports the capture, and the money returned.
   */
  private async endPending(ownerId: string, reason: string): Promise<void> {
    const pending = await this._repo.findByStatus(ownerId, "pending");
    if (!pending) return;
    await this._repo.transition(pending._id as Types.ObjectId, "pending", { status: "ended", endedAt: new Date(), endedReason: reason });
    await this._payments.abandon(String(pending._id), reason).catch((e) => Logger.warn("Could not tell the payment service a selection ended", { reason: (e as Error).message }));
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

  // ------------------------------------------------------------------ for the payment service

  /** Before money is taken: the owner may have a plan, and lapsed months are marked as such. */
  async prepareToPay(ownerId: string): Promise<void> {
    await this.assertEligibleOwner(ownerId);
    await this.sync();
  }

  /** The pending fixed selection to be paid. Refused when it is not one, or its price has changed since. */
  async pendingForPayment(ownerId: string, subscriptionId: string): Promise<IPlanSnapshot> {
    await this.sync();
    return snapshot((await this.loadPending(ownerId, subscriptionId, "fixed")).sub);
  }

  /** The active fixed plan whose next month may be paid now. */
  async renewable(ownerId: string): Promise<IPlanSnapshot> {
    await this.sync();
    const active = await this._repo.findByStatus(ownerId, "active");
    if (!active || active.planType !== "fixed" || !active.expiryDate) throw conflict(M.RENEW_NOT_ACTIVE);
    if (active.cancelledAt) throw conflict(M.RENEW_CANCELLED);
    if (active.expiryDate.getTime() - Date.now() > RENEW_WINDOW_DAYS * DAY_MS) throw conflict(M.RENEW_TOO_EARLY);
    return snapshot(active);
  }

  /** The percentage an owner on the commission plan agreed to, or null when the platform takes nothing from them. */
  async commissionTerms(ownerId: string): Promise<{ subscriptionId: Types.ObjectId; percent: number } | null> {
    const sub = await this._repo.findByStatus(ownerId, "active");
    const percent = sub?.planType === "commission" ? sub.pricing.commissionPercent : undefined;
    return sub && percent !== undefined ? { subscriptionId: sub._id as Types.ObjectId, percent } : null;
  }

  async describe(subscriptionId: string): Promise<ISubscriptionDTO | null> {
    const sub = await this._repo.findById(subscriptionId);
    return sub ? toSubscriptionDTO(sub) : null;
  }

  async records(subscriptionId: string): Promise<IPlanRecords | null> {
    const sub = await this._repo.findById(subscriptionId);
    if (!sub) return null;
    return {
      planType: sub.planType,
      ...(sub.startDate ? { startDate: sub.startDate } : {}),
      ...(sub.expiryDate ? { expiryDate: sub.expiryDate } : {}),
      ...(sub.appliedPayments ? { appliedPayments: sub.appliedPayments } : {}),
      ...(sub.refusedPayments ? { refusedPayments: sub.refusedPayments } : {}),
    };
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
    const [counts, { revenue, commission }, activeByModel, cancelled] = await Promise.all([
      this._repo.statusCounts(),
      this._payments.totals(),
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

  /** One owner's standing for the admin's station review: approval, account block, plan and whether they can operate now. */
  async ownerStanding(ownerId: string): Promise<IAdminOwnerStandingDTO> {
    await this.sync();
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this._owners.find(ownerId) : null;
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

  /** Every owner with their current (or latest) subscription. Owners who never chose a plan show none. */
  async owners(status?: SubscriptionStatus | "none" | "cancelled"): Promise<IAdminOwnerSubscriptionDTO[]> {
    await this.sync();
    const owners = await this._owners.list();
    const subs = await this._repo.currentForOwners(owners.map((o) => new mongoose.Types.ObjectId(o.id)));
    const byOwner = new Map(subs.map((s) => [s.ownerId.toString(), s]));
    const rows = owners.map((o) => {
      const sub = byOwner.get(o.id);
      return { ownerId: o.id, name: o.name, email: o.email, blocked: o.blocked, ownerStatus: o.ownerStatus ?? null, subscription: sub ? toSubscriptionDTO(sub) : null };
    });
    if (!status) return rows;
    const shown = (r: (typeof rows)[number]) => (r.subscription?.status === "active" && r.subscription.cancelledAt ? "cancelled" : r.subscription?.status);
    return rows.filter((r) => (status === "none" ? !r.subscription : shown(r) === status));
  }
}
