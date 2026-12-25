import { createHash } from "node:crypto";
import type { PaymentKind } from "./subscription-payment";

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
/** The part of a reference that names the month: "initial", or the expiry that a renewal adds to. The subscription service reads it. */
export const periodOf = (kind: PaymentKind, plan: { expiryDate?: Date }): string => (kind === "initial" ? "initial" : `renew-${plan.expiryDate?.getTime()}`);
