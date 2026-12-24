import { createHash } from "node:crypto";

export const PAYMENT_PROVIDER = "evspot-signed";
export const WALLET_PROVIDER = "wallet";
/** The history line of money added through Razorpay: one per top-up. */
export const topUpKey = (topUpId: string): string => `topup:${topUpId}`;
/** The wallet marker of a plan payment's debit, and of the refund when the plan could not take it. */
export const planPaymentKey = (paymentId: string): string => `plan:${paymentId}`;
export const planRefundKey = (paymentId: string): string => `${planPaymentKey(paymentId)}#refund`;
/**
 * Money returned for a gateway capture that bought nothing. `extra` is the capture's own id when it is a further capture on a
 * record that already has one; it is hashed to fit a history line's key.
 */
export const gatewayRefundKey = (paymentId: string, extra?: string): string => `gateway:${paymentId}${extra ? `:${createHash("sha256").update(extra).digest("hex").slice(0, 32)}` : ""}#refund`;
/** A wallet payment's reference without its attempt number. `period` is "initial", or the expiry a renewal adds to. */
export const walletReference = (ownerId: string, subscriptionId: string, period: string): string => `wallet:${ownerId}:${subscriptionId}:${period}:`;
/**
 * Whether a payment's money was real. "live" is for a payment collected by a real gateway: so far only a top-up with live Razorpay
 * keys has it.
 * A record without a mode predates this field: it is neither, and is never counted as real.
 */
export const PAYMENT_MODES = ["simulated", "live"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const GATEWAY_CURRENCY = "INR";
/**
 * Why a capture the gateway reported was kept aside instead of being applied or returned. "awaiting_amount" comes from the
 * checkout call, whose signature does not cover an amount: it is settled when the gateway's own report arrives.
 */
export const CAPTURE_REVIEW_REASONS = ["unknown_order", "incomplete", "not_a_gateway_order", "amount_missing", "amount_mismatch", "currency_mismatch", "payment_id_used", "awaiting_amount"] as const;
export type CaptureReviewReason = (typeof CAPTURE_REVIEW_REASONS)[number];
