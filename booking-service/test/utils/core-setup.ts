/*
 * Runs before every integration test file: the real wallet, payment and subscription services, each over its own
 * throwaway database, and stand-ins for the user and station services that answer from those services' own models and
 * rules (see directory.ts). This service is pointed at them all, so wallet, commission, plan, car and station calls go
 * over HTTP, as they do in production.
 */
import { randomBytes } from "node:crypto";
import { afterAll } from "vitest";
import { startPayment } from "../../../payment-service/test/utils/payment-harness";
import { testDatabaseUrl } from "../../../wallet-service/test/utils/test-postgres";
import { startWallet } from "../../../wallet-service/test/utils/wallet-harness";
import { startDirectory } from "./directory";

export const coreDatabase = `mongodb://127.0.0.1:27018/evspot_core_${randomBytes(6).toString("hex")}_test`;
export const walletDatabase = testDatabaseUrl(`evspot_wallet_${randomBytes(6).toString("hex")}_test`);
export const paymentDatabase = `mongodb://127.0.0.1:27018/evspot_payment_${randomBytes(6).toString("hex")}_test`;
// First: the services below read their addresses when they start.
export const wallet = await startWallet(walletDatabase);
process.env.WALLET_SERVICE_URL = wallet.url;
export const payment = await startPayment(paymentDatabase);
process.env.PAYMENT_SERVICE_URL = payment.url;
process.env.SUBSCRIPTION_SERVICE_URL = payment.subscriptions.url;
export const core = await startDirectory(coreDatabase, {
  url: payment.subscriptions.url,
  serviceKey: process.env.INTERNAL_SERVICE_KEY ?? "evspot-development-internal-service-key-not-for-production",
});
process.env.USER_SERVICE_URL = core.url;
process.env.STATION_SERVICE_URL = core.url;
// These tests start on an empty platform, so there are no older bookings to bring over.
process.env.LEGACY_DATA = "none";

afterAll(async () => {
  await payment.stop();
  await wallet.stop();
  await core.stop();
});
