/*
 * How the payment service writes plan money, for the report to check it by: the keys it moves wallet money under, and its
 * commission rule. Kept equal to payment-service/src/constants/subscription.constants.ts and commission.service.ts, whose
 * tests run this report over what that service writes.
 */
import { createHash } from "node:crypto";

export const planPaymentKey = (paymentId: string): string => `plan:${paymentId}`;
export const gatewayRefundKey = (paymentId: string, extra?: string): string => `gateway:${paymentId}${extra ? `:${createHash("sha256").update(extra).digest("hex").slice(0, 32)}` : ""}#refund`;
/** The commission on an amount, in whole paise, rounded half up. Never more than the amount. */
export const commissionFor = (grossPaise: number, percent: number): number => Math.min(grossPaise, Math.round((grossPaise * percent) / 100));
