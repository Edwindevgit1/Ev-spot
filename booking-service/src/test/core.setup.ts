/*
 * Runs before every integration test file: the real EV Spot server, wallet, payment and subscription services, each over
 * its own throwaway database, and a stand-in for the user service that answers from the server's (which is where these tests make
 * their accounts). This service is pointed at them all, so wallet, commission, plan, car and station calls go over HTTP to the
 * real code, as they do in production.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { afterAll } from "vitest";
import { startCore } from "../../../server/src/test/coreHarness.js";
import { startPayment } from "../../../payment-service/src/test/paymentHarness";
import { startWallet } from "../../../wallet-service/src/test/walletHarness";

export const coreDatabase = `mongodb://127.0.0.1:27018/evspot_core_${randomBytes(6).toString("hex")}_test`;
export const walletDatabase = `mongodb://127.0.0.1:27018/evspot_wallet_${randomBytes(6).toString("hex")}_test`;
export const paymentDatabase = `mongodb://127.0.0.1:27018/evspot_payment_${randomBytes(6).toString("hex")}_test`;
// First: the server reads their addresses when it starts.
export const wallet = await startWallet(walletDatabase);
process.env.WALLET_SERVICE_URL = wallet.url;
export const payment = await startPayment(paymentDatabase);
process.env.PAYMENT_SERVICE_URL = payment.url;
process.env.SUBSCRIPTION_SERVICE_URL = payment.subscriptions.url;
export const core = await startCore(coreDatabase);
// The server's money report reads wallets and plan money where they are.
const { usePaymentDatabase, useSubscriptionDatabase, useWalletDatabase } = await import("../../../server/src/modules/reconciliation/records.js");
useWalletDatabase(wallet.connection.db as never);
usePaymentDatabase(payment.connection.db as never);
useSubscriptionDatabase(payment.subscriptions.connection.db as never);

const account = (u: any) => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  role: u.role,
  ...(u.ownerStatus ? { ownerStatus: u.ownerStatus } : {}),
  blocked: !!u.blocked,
  createdAt: u.createdAt.toISOString(),
});
const users = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", "http://users.test");
    const answer = (status: number, data?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: status < 400, message: "", ...(data ? { data } : {}) }));
    };
    const id = url.pathname.split("/")[3];
    if (id) {
      const found = /^[a-f0-9]{24}$/.test(id) ? await core.User.findById(id) : null;
      return found ? answer(200, { account: account(found) }) : answer(404);
    }
    if (url.searchParams.get("role") === "owner") return answer(200, { accounts: (await core.User.find({ role: "owner" })).map(account) });
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((v) => /^[a-f0-9]{24}$/.test(v));
    answer(200, { accounts: (await core.User.find({ _id: { $in: ids } })).map(account) });
  })().catch((e: unknown) => res.destroy(e as Error));
});
await new Promise<void>((done) => users.listen(0, "127.0.0.1", done));

process.env.SERVER_URL = core.url;
process.env.USER_SERVICE_URL = `http://127.0.0.1:${(users.address() as AddressInfo).port}`;

afterAll(async () => {
  users.closeAllConnections();
  users.close();
  await payment.stop();
  await wallet.stop();
  await core.stop();
});
