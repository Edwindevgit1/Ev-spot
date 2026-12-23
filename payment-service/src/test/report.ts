/*
 * The server's reconciliation report (server/src/modules/reconciliation) over this service's, the subscription service's and the wallet's records: what
 * a payment leaves must agree in it. Needs the server's packages installed. Loaded by path, like the wallet: see wallet.ts.
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { afterAll } from "vitest";
import type { TestSubscriptions } from "./subscriptionService";
import type { TestWallet } from "./wallet";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "../../../server/");

export interface Finding {
  code: string;
  severity: string;
  amountPaise?: number;
  refs: { userId?: string; captureIds?: string[] };
}
type Reconcile = (now: Date, graceMs: number) => Promise<{ findings: Finding[] }>;

/** The report, over an empty server database: no bookings and no walk-ins. */
export async function reportOver(wallet: TestWallet, subscriptions: TestSubscriptions): Promise<Reconcile> {
  const load = async (file: string) => (await import(/* @vite-ignore */ join(SERVER, "src/modules/reconciliation", file))) as Record<string, any>;
  // The server's own copy of mongoose, which its models are on.
  const serverMongoose = ((await import(/* @vite-ignore */ pathToFileURL(createRequire(join(SERVER, "package.json")).resolve("mongoose")).href)) as { default: typeof mongoose }).default;
  await serverMongoose.connect(`mongodb://127.0.0.1:27018/evspot_report_${randomBytes(6).toString("hex")}_test`);
  afterAll(async () => {
    await serverMongoose.connection.dropDatabase();
    await serverMongoose.disconnect();
  });
  const { useWalletDatabase, usePaymentDatabase, useSubscriptionDatabase } = await load("records.ts");
  useWalletDatabase(wallet.connection.db);
  return async (now, graceMs) => {
    useSubscriptionDatabase(subscriptions.connection.db);
    usePaymentDatabase(mongoose.connection.db);
    return await (await load("report.ts")).reconcile(now, graceMs);
  };
}
