import type { Types } from "mongoose";
import type { CommissionTransaction } from "../../domain/commission-transaction";
import type { CaptureReviewReason, GatewayCaptureReview } from "../../domain/gateway-capture-review";
import type { PaymentMode } from "../../domain/payment-mode";
import type { RevenueEntry } from "../../domain/revenue-entry";
import type { SubscriptionPayment } from "../../domain/subscription-payment";

/** Plan payments, the revenue they make and the platform's commissions. */
export abstract class PaymentRepository {
  abstract createPayment(data: Partial<SubscriptionPayment>): Promise<SubscriptionPayment>;

  abstract findPayment(id: string): Promise<SubscriptionPayment | null>;

  abstract findPaymentByProviderId(providerPaymentId: string): Promise<SubscriptionPayment | null>;

  abstract findPaymentByOrder(orderId: string): Promise<SubscriptionPayment | null>;

  /** The order still waiting for a capture. With `period`, only one opened for that month. */
  abstract openPaymentFor(subscriptionId: Types.ObjectId | string, period?: string): Promise<SubscriptionPayment | null>;

  /**
   * Saves a gateway capture on its record, once, before anything is done about it. A record that had failed is opened again:
   * the money was taken after all. Null when the record already has a capture, or is paid.
   */
  abstract capturePayment(id: Types.ObjectId, providerPaymentId: string): Promise<SubscriptionPayment | null>;

  /** Keeps a capture that cannot be acted on. Once per order, gateway payment and reason. */
  abstract noteCapture(review: Partial<GatewayCaptureReview> & { orderId: string; providerPaymentId: string; reason: CaptureReviewReason }): Promise<void>;

  /** Ties a gateway payment id to one record, for good. False when another record has it. */
  abstract claimGatewayPayment(providerPaymentId: string, paymentId: Types.ObjectId): Promise<boolean>;

  /** A further capture on a record that already has one. Noted once. */
  abstract addExtraCapture(id: Types.ObjectId, providerPaymentId: string): Promise<void>;

  abstract markExtraReturned(id: Types.ObjectId, providerPaymentId: string): Promise<void>;

  /** Gives up an order nothing was captured on. A record with a capture is only closed by applying or returning it. */
  abstract failUncaptured(id: Types.ObjectId, reason: string): Promise<SubscriptionPayment | null>;

  /** Whether another payment bought time on this plan after `since`. For gateway orders opened before orders named their month. */
  abstract paidSince(subscriptionId: Types.ObjectId, since: Date, except: Types.ObjectId): Promise<boolean>;

  /** created -> paid or failed, once. Null when the payment was already settled. */
  abstract settlePayment(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<SubscriptionPayment | null>;

  /** The attempts made under one wallet reference, oldest first. */
  abstract walletAttempts(subscriptionId: Types.ObjectId, prefix: string): Promise<SubscriptionPayment[]>;

  /** Every open payment of a plan. */
  abstract openPayments(subscriptionId: Types.ObjectId | string): Promise<SubscriptionPayment[]>;

  /**
   * Payments with something left to do: wallet payments not finished, captures neither applied nor returned, and simulated
   * extra captures not yet returned. Those the sweep has not tried come first, then the longest since a try. `before` leaves
   * out any changed since then. Wallet ones made before references had this form are left alone.
   */
  abstract unfinishedPayments(filter: { ownerId?: string; before?: Date }, limit?: number): Promise<SubscriptionPayment[]>;

  /** Notes a try by the sweep. `updatedAt` stays, so that the payment does not look newer than it is. */
  abstract markRecoveryTried(id: Types.ObjectId, at: Date): Promise<void>;

  abstract listPayments(filter: { ownerId?: string }, limit?: number): Promise<SubscriptionPayment[]>;

  /** Paid payments with no revenue line: how much, and the latest of them. */
  abstract paidWithoutRevenue(limit?: number): Promise<{ totalPaise: number; count: number; payments: SubscriptionPayment[] }>;

  /** Null when this booking already has a commission record. */
  abstract createCommission(data: Partial<CommissionTransaction>): Promise<CommissionTransaction | null>;

  abstract findCommissionByBooking(bookingId: Types.ObjectId | string): Promise<CommissionTransaction | null>;

  /** Applies the change only if the refunded total is still what the caller read, so two refunds cannot overwrite each other. */
  abstract updateCommission(id: Types.ObjectId | string, expectedRefundedPaise: number | null, set: Record<string, unknown>, push?: Record<string, unknown>): Promise<CommissionTransaction | null>;

  abstract listCommissions(filter: { ownerId?: string }, limit?: number): Promise<CommissionTransaction[]>;

  abstract commissionTotals(ownerId?: string): Promise<{ grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number }>;

  /** The commissions added up by mode, as revenueTotals does: a record without one is unclassified, never live. */
  abstract commissionTotalsByMode(): Promise<Record<PaymentMode | "unclassified", { grossPaise: number; commissionPaise: number; count: number }>>;

  /** Records one payment's revenue. Returns false when this payment was already counted. */
  abstract creditRevenue(data: Pick<RevenueEntry, "paymentId" | "ownerId" | "subscriptionId" | "kind" | "planType" | "amountPaise" | "mode">): Promise<boolean>;

  /** The revenue lines added up by mode. A line without one is unclassified, never live. */
  abstract revenueTotals(): Promise<Record<PaymentMode | "unclassified", { totalPaise: number; count: number }>>;

  abstract listRevenueEntries(limit?: number): Promise<RevenueEntry[]>;
}
