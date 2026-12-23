/*
 * The payment service (payment-service/) beside this server's tests: its real routes over a throwaway database of its own,
 * so an owner is live here because of a real plan there. Needs its packages installed (`npm ci` in payment-service/).
 * Loaded by a path held in a variable, like the wallet service: see wallet.ts.
 */
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { usePaymentDatabase } from "../modules/reconciliation/records.js";
import { startTestUsers } from "./users.js";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "../../../payment-service/src/test/paymentHarness.ts");

export interface TestPayment {
  url: string;
  connection: { db?: unknown };
  /** Its mongoose models, by name. */
  models: Record<"SubscriptionPlan" | "OwnerSubscription" | "SubscriptionPayment" | "RevenueEntry" | "CommissionTransaction", any>;
  stop(): Promise<void>;
}

/** Start it before the app is imported: the app reads the service's address when it loads. */
export async function startTestPayment(): Promise<TestPayment> {
  await startTestUsers();
  const { startPayment } = (await import(/* @vite-ignore */ HARNESS)) as { startPayment: (uri: string) => Promise<TestPayment> };
  const payment = await startPayment(`mongodb://127.0.0.1:27018/evspot_payment_${randomBytes(6).toString("hex")}_test`);
  process.env.PAYMENT_SERVICE_URL = payment.url;
  usePaymentDatabase(payment.connection.db as never);
  return payment;
}
