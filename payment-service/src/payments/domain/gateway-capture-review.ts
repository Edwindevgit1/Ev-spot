import type { Types } from "mongoose";

/**
 * Why a capture the gateway reported was kept aside instead of being applied or returned. "awaiting_amount" comes from the
 * checkout call, whose signature does not cover an amount: it is settled when the gateway's own report arrives.
 */
export const CAPTURE_REVIEW_REASONS = ["unknown_order", "incomplete", "not_a_gateway_order", "amount_missing", "amount_mismatch", "currency_mismatch", "payment_id_used", "awaiting_amount"] as const;
export type CaptureReviewReason = (typeof CAPTURE_REVIEW_REASONS)[number];

/**
 * A capture the gateway reported that could not be acted on, kept for a person to look at.
 * Nothing here moves money. One row per order, gateway payment and reason, however often it is reported.
 */
export interface GatewayCaptureReview {
  _id: Types.ObjectId;
  orderId: string;
  providerPaymentId: string;
  reason: CaptureReviewReason;
  /** The payment record of the order, when there is one. */
  paymentId?: Types.ObjectId;
  ownerId?: Types.ObjectId;
  /** As reported, when it was reported. */
  amountPaise?: number;
  currency?: string;
  createdAt: Date;
}
