import { Injectable } from "@nestjs/common";
import type { ObjectId } from "bson";
import type { IAppliedPayment, IOwnerSubscription } from "./domain/subscription";
import { SubscriptionRepository } from "./infrastructure/persistence/subscription.repository";
import { addMonth } from "./domain/add-month";

/** A payment of the payment service, as far as the plan needs to know it. */
export interface IPlanPaymentRef {
  paymentId: ObjectId;
  ownerId: ObjectId;
  subscriptionId: ObjectId;
  kind: "initial" | "renewal";
  createdAt: Date;
  /** The month it was opened for, "initial" or "renew-<expiry>". Absent on gateway orders from before orders named it. */
  period?: string;
  /** Without a period only: whether another payment for this plan was marked paid since this one was made. */
  otherPaidSince?: boolean;
}

/** The part of a payment's period that names a renewal: the expiry that it adds to. The payment service writes the same. */
export const renewalPeriod = (sub: Pick<IOwnerSubscription, "expiryDate">): string => `renew-${sub.expiryDate?.getTime()}`;

/**
 * The plan's side of a payment. The payment service takes the money and asks here for the month, so that each plan month is
 * bought once however often and however it is paid for.
 *
 * The month is decided on the subscription: one update activates or extends it, only while that month is still due, and notes
 * the payment there. Whichever payment gets there first wins; any other is refused there and its money is returned by the
 * payment service. Asking again about a payment gets the same answer, so a caller that got none simply asks again.
 */
@Injectable()
export class PlanPaymentsService {
  constructor(private readonly subscriptionRepository: SubscriptionRepository) {}

  /**
   * Whether the month this payment was made for can still be given. A renewal's month is gone once the expiry has moved, which
   * means it was bought some other way; the money is then returned, not spent on the month after.
   */
  async stillDue(ref: IPlanPaymentRef): Promise<boolean> {
    return this.due(await this.subscriptionRepository.findById(ref.subscriptionId.toString()), ref);
  }

  private due(sub: IOwnerSubscription | null, ref: IPlanPaymentRef): boolean {
    if (!sub || sub.ownerId.toString() !== ref.ownerId.toString()) return false;
    if (ref.kind === "initial") return sub.status === "pending";
    if (sub.status !== "active" && sub.status !== "expired") return false;
    if (ref.period) return ref.period === renewalPeriod(sub);
    // Only if nothing else was bought on this plan since the order was opened.
    if (sub.appliedPayments?.some((a) => a.at && a.at >= ref.createdAt)) return false;
    return !ref.otherPaidSince;
  }

  /** Activates or extends the plan for this payment, once. Null when the plan refuses it, which is then final. */
  async apply(ref: IPlanPaymentRef): Promise<IAppliedPayment | null> {
    const applied = await this.decide(ref);
    // A plan that was ended to make way for this one has nothing to make way for.
    if (!applied) await this.subscriptionRepository.restoreEndedFor(ref.ownerId, ref.paymentId);
    return applied;
  }

  private async decide(ref: IPlanPaymentRef): Promise<IAppliedPayment | null> {
    const ownerId = ref.ownerId.toString();
    const same = (p: ObjectId) => p.toString() === ref.paymentId.toString();
    for (let attempt = 0; attempt < 3; attempt++) {
      const sub = await this.subscriptionRepository.findById(ref.subscriptionId.toString());
      if (!sub) return null;
      const done = sub.appliedPayments?.find((a) => same(a.paymentId));
      if (done) return done;
      if (sub.refusedPayments?.some(same)) return null;

      if (!this.due(sub, ref)) {
        // Decided on the plan itself, so that no other worker can apply it after the money is returned.
        if (await this.subscriptionRepository.refusePayment(sub._id, ref.paymentId)) return null;
        continue;
      }
      const now = new Date();
      // A renewal adds to the month that is running; anything else starts now.
      const start = ref.kind === "renewal" && sub.status === "active" && sub.expiryDate && sub.expiryDate > now ? sub.expiryDate : now;
      const entry = { paymentId: ref.paymentId, periodStart: start, periodEnd: addMonth(start), at: now };
      const paidFor = { expiryDate: entry.periodEnd, paymentStatus: "paid", renewalStatus: "scheduled" };

      if (ref.kind === "initial" && sub.status === "pending") {
        const previous = await this.subscriptionRepository.findByStatus(ownerId, "active");
        const ended =
          previous && previous._id.toString() !== sub._id.toString()
            ? await this.subscriptionRepository.transition(previous._id, "active", {
                status: "ended",
                endedAt: now,
                endedReason: `Switched to the ${sub.planType} plan`,
                endedForPayment: ref.paymentId,
              })
            : null;
        if (await this.subscriptionRepository.applyPayment(sub._id, { status: "pending" }, { status: "active", startDate: start, ...paidFor }, entry)) return entry;
        if (ended) await this.subscriptionRepository.restoreActive(ended._id).catch(() => undefined);
        continue;
      }
      if (ref.kind === "renewal" && sub.status === "active") {
        if (await this.subscriptionRepository.applyPayment(sub._id, { status: "active", expiryDate: sub.expiryDate }, paidFor, entry)) return entry;
        continue;
      }
      // The month ran out while the payment was in flight. The owner has paid, so the same plan comes back, if nothing took its place.
      if (ref.kind === "renewal" && sub.status === "expired" && !(await this.subscriptionRepository.findByStatus(ownerId, "active"))) {
        if (await this.subscriptionRepository.applyPayment(sub._id, { status: "expired", expiryDate: sub.expiryDate }, { status: "active", startDate: start, ...paidFor }, entry)) return entry;
        continue;
      }
      // Decided on the plan itself, so that no other worker can apply it after the money is returned.
      if (await this.subscriptionRepository.refusePayment(sub._id, ref.paymentId)) return null;
    }
    throw new Error(`The plan for payment ${ref.paymentId.toString()} kept changing; it will be tried again.`);
  }
}
