/*
 * The payment service (payment-service/) and the subscription service beside this server's tests: their real routes over
 * throwaway databases of their own, so an owner is live here because of a real plan there. Needs the packages of both
 * installed (`npm ci` in payment-service/ and subscription-service/).
 * Loaded by a path held in a variable, like the wallet service: see wallet.ts.
 */
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { usePaymentDatabase, useSubscriptionDatabase } from "../modules/reconciliation/records.js";
import { startTestUsers } from "./users.js";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "../../../payment-service/src/test/paymentHarness.ts");

export interface TestPayment {
  url: string;
  connection: { db?: unknown };
  /** The subscription service, which runs beside it. */
  subscriptions: { url: string; connection: { db?: unknown } };
  /** Both services' mongoose models, by name. */
  models: Record<"SubscriptionPlan" | "OwnerSubscription" | "SubscriptionPayment" | "RevenueEntry" | "CommissionTransaction", any>;
  stop(): Promise<void>;
}

/** Start it before the app is imported: the app reads the service's address when it loads. */
export async function startTestPayment(): Promise<TestPayment> {
  await startTestUsers();
  const { startPayment } = (await import(/* @vite-ignore */ HARNESS)) as { startPayment: (uri: string) => Promise<TestPayment> };
  const payment = await startPayment(`mongodb://127.0.0.1:27018/evspot_payment_${randomBytes(6).toString("hex")}_test`);
  process.env.PAYMENT_SERVICE_URL = payment.url;
  process.env.SUBSCRIPTION_SERVICE_URL = payment.subscriptions.url;
  usePaymentDatabase(payment.connection.db as never);
  useSubscriptionDatabase(payment.subscriptions.connection.db as never);
  return payment;
}
