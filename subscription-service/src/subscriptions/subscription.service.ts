import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ObjectId } from "bson";
import { ERROR_CODES } from "../constants/error-codes";
import { ADMIN_MESSAGES, SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { AGREEMENT_VERSION, RENEW_WINDOW_DAYS, type PlanModel, type SubscriptionStatus } from "../constants/plans";
import { AppError } from "../utils/app-error";
import { PaymentClient, type PaymentView } from "../clients/payment/payment.client";
import { NotificationsService } from "../notifications/notifications.service";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPlan } from "./domain/subscription";
import type {
  AdminOwnerStandingDto,
  AdminOwnerSubscriptionDto,
  CurrentSubscriptionDto,
  HistoryDto,
  OwnerPlansDto,
  PlanDto,
  SubscriptionDto,
  SubscriptionSummaryDto,
  SwitchRuleDto,
} from "./dto/subscription.dto";
import { SubscriptionRepository } from "./infrastructure/persistence/subscription.repository";
import { OwnerAccessService } from "./owner-access.service";
import { OwnerDirectoryService } from "./owner-directory.service";
import { toPlanDto, toSubscriptionDto } from "./subscription.mapper";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A subscription as the payment service needs it to charge for a month of it. */
export interface IPlanSnapshot {
  _id: ObjectId;
  ownerId: ObjectId;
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
  refusedPayments?: ObjectId[];
}

const snapshot = (s: IOwnerSubscription): IPlanSnapshot => ({
  _id: s._id as ObjectId,
  ownerId: s.ownerId,
  planType: s.planType,
  status: s.status,
  ...(s.expiryDate ? { expiryDate: s.expiryDate } : {}),
  pricing: { monthlyAmountPaise: s.pricing.monthlyAmountPaise },
});

const isDuplicateKey = (e: unknown): boolean => (e as { code?: string }).code === "23505";
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, HttpStatus.CONFLICT, code);

/** A plan can be chosen only when the admin enabled it and gave it a valid price. */
const isOffered = (p: ISubscriptionPlan | null): p is ISubscriptionPlan =>
  !!p && p.enabled && (p.planType === "fixed" ? (p.monthlyAmountPaise ?? 0) > 0 : (p.commissionPercent ?? 0) > 0 && (p.commissionPercent ?? 0) <= 100);

export interface PlanPricingInput {
  monthlyAmountPaise?: number;
  commissionPercent?: number;
  enabled?: boolean;
}

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly notificationsService: NotificationsService,
    /** Who owners are: the user service knows. */
    private readonly ownerDirectoryService: OwnerDirectoryService,
    /** Plan payments and their money: the payment service's. */
    private readonly paymentClient: PaymentClient,
    private readonly ownerAccessService: OwnerAccessService,
  ) {}

  // ------------------------------------------------------------------ owner

  /** Moves fixed plans whose month ended to expired, and flags the ones about to. Cheap and indexed; runs on every read. */
  private async sync(): Promise<void> {
    const now = new Date();
    await this.subscriptionRepository.expireLapsedFixed(now);
    await this.subscriptionRepository.markRenewalDue(now, new Date(now.getTime() + RENEW_WINDOW_DAYS * DAY_MS));
  }

  /** The rules for moving to a model, given what the owner has now. */
  private switchRule(active: IOwnerSubscription | null, plan: ISubscriptionPlan | null, model: PlanModel): SwitchRuleDto {
    if (active?.planType === model && active.cancelledAt) return { allowed: false, reason: M.CANCELLED_WAIT };
    if (active?.planType === model) return { allowed: false, reason: model === "fixed" ? "You are on this plan. Renew it when it is due." : M.ALREADY_ACTIVE };
    if (!isOffered(plan)) return { allowed: false, reason: M.PLAN_UNAVAILABLE };
    if (model === "commission" && active?.planType === "fixed" && active.expiryDate && active.expiryDate.getTime() > Date.now()) return { allowed: false, reason: M.SWITCH_BLOCKED };
    return { allowed: true };
  }

  async plans(ownerId: string): Promise<OwnerPlansDto> {
    const plans = await this.subscriptionRepository.ensurePlans();
    return { plans: plans.filter(isOffered).map(toPlanDto), current: await this.current(ownerId) };
  }

  async current(ownerId: string): Promise<CurrentSubscriptionDto> {
    await this.sync();
    const [active, pending, plans] = await Promise.all([
      this.subscriptionRepository.findByStatus(ownerId, "active"),
      this.subscriptionRepository.findByStatus(ownerId, "pending"),
      this.subscriptionRepository.ensurePlans(),
    ]);
    const planOf = (m: PlanModel) => plans.find((p) => p.planType === m) ?? null;
    const target = pending ?? active;
    const money = await this.paymentView(target?._id?.toString() ?? null);
    const nextRenewal = active?.planType === "fixed" && !active.cancelledAt ? (active.expiryDate ?? null) : null;
    return {
      access: await this.ownerAccessService.accessOf(ownerId),
      active: active ? toSubscriptionDto(active) : null,
      pending: pending ? toSubscriptionDto(pending) : null,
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
  private async paymentView(subscriptionId: string | null): Promise<PaymentView> {
    try {
      return await this.paymentClient.view(subscriptionId);
    } catch (e) {
      this.logger.warn("Could not ask the payment service about a plan", { reason: (e as Error).message });
      return { openPayment: null, testPaymentsEnabled: false, paymentsConfigured: false };
    }
  }

  async history(ownerId: string): Promise<HistoryDto> {
    await this.sync();
    const [subs, payments] = await Promise.all([this.subscriptionRepository.listByOwner(ownerId), this.paymentClient.list(ownerId)]);
    return { subscriptions: subs.map(toSubscriptionDto), payments };
  }

  private async assertEligibleOwner(ownerId: string): Promise<void> {
    const owner = await this.ownerDirectoryService.find(ownerId);
    if (!owner || owner.role !== "owner" || owner.ownerStatus !== "approved" || owner.blocked) throw new AppError(M.OWNER_NOT_ELIGIBLE, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }

  /** Records the owner's choice as pending. Nothing is active until the payment is verified or the terms are accepted. */
  async select(ownerId: string, model: PlanModel): Promise<SubscriptionDto> {
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    const plan = await this.subscriptionRepository.findPlan(model);
    if (!isOffered(plan)) throw new AppError(M.PLAN_UNAVAILABLE, HttpStatus.BAD_REQUEST, ERROR_CODES.PLAN_UNAVAILABLE);
    const active = await this.subscriptionRepository.findByStatus(ownerId, "active");
    const rule = this.switchRule(active, plan, model);
    if (!rule.allowed) throw conflict(rule.reason ?? M.PLAN_UNAVAILABLE, active?.planType === model ? ERROR_CODES.SUBSCRIPTION_CONFLICT : ERROR_CODES.SWITCH_BLOCKED);

    await this.endPending(ownerId, "Replaced by a new selection");
    try {
      const created = await this.subscriptionRepository.create({
        ownerId: new ObjectId(ownerId),
        planType: model,
        status: "pending",
        pricing: { planVersion: plan.version, ...(model === "fixed" ? { monthlyAmountPaise: plan.monthlyAmountPaise! } : { commissionPercent: plan.commissionPercent! }) },
        paymentStatus: model === "fixed" ? "unpaid" : "not_required",
        renewalStatus: "not_applicable",
      });
      return toSubscriptionDto(created);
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
  async cancel(ownerId: string): Promise<CurrentSubscriptionDto> {
    await this.sync();
    const [active, pending] = await Promise.all([this.subscriptionRepository.findByStatus(ownerId, "active"), this.subscriptionRepository.findByStatus(ownerId, "pending")]);
    if (!active && !pending) throw conflict(M.NOTHING_TO_CANCEL);

    if (active) {
      const ended = await this.subscriptionRepository.transition(active._id, "active", { status: "ended", endedAt: new Date(), endedReason: "Cancelled by the owner" });
      if (!ended) throw conflict(M.NOTHING_TO_CANCEL);
      await this.notificationsService.notify(ownerId, M.NOTIFY_CANCELLED_TITLE, active.planType === "fixed" ? M.NOTIFY_CANCELLED_BODY_FIXED : M.NOTIFY_CANCELLED_BODY_COMMISSION);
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
    const pending = await this.subscriptionRepository.findByStatus(ownerId, "pending");
    if (!pending) return;
    await this.subscriptionRepository.transition(pending._id as ObjectId, "pending", { status: "ended", endedAt: new Date(), endedReason: reason });
    await this.paymentClient.abandon(String(pending._id), reason).catch((e) => this.logger.warn("Could not tell the payment service a selection ended", { reason: (e as Error).message }));
  }

  /** The pending selection, still at the price the owner saw. Otherwise it is dropped and the owner must choose again. */
  private async loadPending(ownerId: string, subscriptionId: string, model: PlanModel): Promise<{ sub: IOwnerSubscription; plan: ISubscriptionPlan }> {
    const sub = await this.subscriptionRepository.findOwned(ownerId, subscriptionId);
    if (!sub) throw new AppError(M.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (sub.planType !== model) throw new AppError(M.WRONG_MODEL, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (sub.status !== "pending") throw conflict(M.NOT_PENDING);
    const plan = await this.subscriptionRepository.findPlan(model);
    if (!isOffered(plan)) throw new AppError(M.PLAN_UNAVAILABLE, HttpStatus.BAD_REQUEST, ERROR_CODES.PLAN_UNAVAILABLE);
    if (plan.version !== sub.pricing.planVersion) {
      await this.endPending(ownerId, "Price changed before activation");
      throw conflict(M.PRICE_CHANGED, ERROR_CODES.PRICE_CHANGED);
    }
    return { sub, plan };
  }

  /** The owner accepted the commission terms. This is the only thing that activates a commission plan. */
  async acceptCommission(ownerId: string, subscriptionId: string, accepted: boolean): Promise<SubscriptionDto> {
    if (!accepted) throw new AppError(M.AGREEMENT_REQUIRED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { accept: M.AGREEMENT_REQUIRED });
    await this.assertEligibleOwner(ownerId);
    await this.sync();
    const { sub } = await this.loadPending(ownerId, subscriptionId, "commission");
    const active = await this.subscriptionRepository.findByStatus(ownerId, "active");
    if (active?.planType === "fixed" && active.expiryDate && active.expiryDate.getTime() > Date.now()) throw conflict(M.SWITCH_BLOCKED, ERROR_CODES.SWITCH_BLOCKED);

    const now = new Date();
    const activated = await this.activate(ownerId, sub, active, {
      startDate: now,
      agreementAcceptedAt: now,
      agreementVersion: AGREEMENT_VERSION,
      renewalStatus: "not_applicable",
    });
    await this.notificationsService.notify(ownerId, M.NOTIFY_ACTIVE_TITLE, `Your commission plan is active: ${sub.pricing.commissionPercent}% of each paid charging transaction.`);
    return toSubscriptionDto(activated);
  }

  /** Ends the owner's current plan (if any) and makes this one active. Puts the old plan back if the new one cannot be saved. */
  private async activate(ownerId: string, sub: IOwnerSubscription, previous: IOwnerSubscription | null, set: Record<string, unknown>): Promise<IOwnerSubscription> {
    const now = new Date();
    if (previous) await this.subscriptionRepository.transition(previous._id, "active", { status: "ended", endedAt: now, endedReason: `Switched to the ${sub.planType} plan` });
    try {
      const done = await this.subscriptionRepository.transition(sub._id, "pending", { status: "active", ...set });
      if (!done) throw conflict(M.NOT_PENDING);
      return done;
    } catch (e) {
      if (previous) await this.subscriptionRepository.restoreActive(previous._id).catch(() => undefined);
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
    const active = await this.subscriptionRepository.findByStatus(ownerId, "active");
    if (!active || active.planType !== "fixed" || !active.expiryDate) throw conflict(M.RENEW_NOT_ACTIVE);
    if (active.cancelledAt) throw conflict(M.RENEW_CANCELLED);
    if (active.expiryDate.getTime() - Date.now() > RENEW_WINDOW_DAYS * DAY_MS) throw conflict(M.RENEW_TOO_EARLY);
    return snapshot(active);
  }

  /** The percentage an owner on the commission plan agreed to, or null when the platform takes nothing from them. */
  async commissionTerms(ownerId: string): Promise<{ subscriptionId: ObjectId; percent: number } | null> {
    const sub = await this.subscriptionRepository.findByStatus(ownerId, "active");
    const percent = sub?.planType === "commission" ? sub.pricing.commissionPercent : undefined;
    return sub && percent !== undefined ? { subscriptionId: sub._id as ObjectId, percent } : null;
  }

  async describe(subscriptionId: string): Promise<SubscriptionDto | null> {
    const sub = await this.subscriptionRepository.findById(subscriptionId);
    return sub ? toSubscriptionDto(sub) : null;
  }

  async records(subscriptionId: string): Promise<IPlanRecords | null> {
    const sub = await this.subscriptionRepository.findById(subscriptionId);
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

  async adminPlans(): Promise<PlanDto[]> {
    return (await this.subscriptionRepository.ensurePlans()).map(toPlanDto);
  }

  /** Sets the price, and optionally switches the plan on or off. A plan can only be on with a valid price. */
  async updatePlan(adminId: string, model: PlanModel, input: PlanPricingInput): Promise<PlanDto> {
    await this.subscriptionRepository.ensurePlans();
    const plan = (await this.subscriptionRepository.findPlan(model))!;
    const set: Record<string, unknown> = { updatedBy: adminId };
    let priceChanged = false;

    if (input.monthlyAmountPaise !== undefined) {
      if (model !== "fixed") throw new AppError(M.FIELD_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { monthlyAmountRupees: M.FIELD_MISMATCH });
      set.monthlyAmountPaise = input.monthlyAmountPaise;
      priceChanged = input.monthlyAmountPaise !== plan.monthlyAmountPaise;
    }
    if (input.commissionPercent !== undefined) {
      if (model !== "commission") throw new AppError(M.FIELD_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { commissionPercent: M.FIELD_MISMATCH });
      set.commissionPercent = input.commissionPercent;
      priceChanged = input.commissionPercent !== plan.commissionPercent;
    }
    if (input.enabled !== undefined) set.enabled = input.enabled;

    const hasPrice = model === "fixed" ? (set.monthlyAmountPaise ?? plan.monthlyAmountPaise) !== undefined : (set.commissionPercent ?? plan.commissionPercent) !== undefined;
    if ((input.enabled ?? plan.enabled) && !hasPrice) throw new AppError(M.PLAN_NEEDS_PRICE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { enabled: M.PLAN_NEEDS_PRICE });

    const saved = await this.subscriptionRepository.savePlan(model, set, priceChanged);
    return toPlanDto(saved!);
  }

  async summary(): Promise<SubscriptionSummaryDto> {
    await this.sync();
    const [counts, { revenue, commission }, activeByModel, cancelled] = await Promise.all([
      this.subscriptionRepository.statusCounts(),
      this.paymentClient.totals(),
      this.subscriptionRepository.activeByModel(),
      this.subscriptionRepository.cancelledRunningCount(),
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
  async ownerStanding(ownerId: string): Promise<AdminOwnerStandingDto> {
    await this.sync();
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this.ownerDirectoryService.find(ownerId) : null;
    if (!owner || owner.role !== "owner") throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const [sub] = await this.subscriptionRepository.currentForOwners([new ObjectId(ownerId)]);
    return {
      ownerId,
      ownerStatus: owner.ownerStatus ?? null,
      blocked: !!owner.blocked,
      subscription: sub ? toSubscriptionDto(sub) : null,
      access: await this.ownerAccessService.accessOf(ownerId),
    };
  }

  /** Every owner with their current (or latest) subscription. Owners who never chose a plan show none. */
  async owners(status?: SubscriptionStatus | "none" | "cancelled"): Promise<AdminOwnerSubscriptionDto[]> {
    await this.sync();
    const owners = await this.ownerDirectoryService.list();
    const subs = await this.subscriptionRepository.currentForOwners(owners.map((o) => new ObjectId(o.id)));
    const byOwner = new Map(subs.map((s) => [s.ownerId.toString(), s]));
    const rows = owners.map((o) => {
      const sub = byOwner.get(o.id);
      return { ownerId: o.id, name: o.name, email: o.email, blocked: o.blocked, ownerStatus: o.ownerStatus ?? null, subscription: sub ? toSubscriptionDto(sub) : null };
    });
    if (!status) return rows;
    const shown = (r: (typeof rows)[number]) => (r.subscription?.status === "active" && r.subscription.cancelledAt ? "cancelled" : r.subscription?.status);
    return rows.filter((r) => (status === "none" ? !r.subscription : shown(r) === status));
  }
}
