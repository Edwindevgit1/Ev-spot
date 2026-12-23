/*
 * Shared setup for Supertest integration tests: the real Express app and a real, throwaway MongoDB.
 *
 *   const { app, createAccount, signIn } = await setupIntegration("evspot_car_test");
 *   const { app, wallet } = await setupIntegration("evspot_plan_test", { wallet: true });
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - The database is dropped before the file's tests and again after them, so no test data is left behind.
 * - Signing in belongs to the auth service (auth-service/), which is not running here: `signIn` makes the session cookie itself.
 * - src/test/setup.ts refuses any database that is not a local *_test one.
 * - The payment and subscription services always run beside the app (see payment.ts): an owner's stations are shown only with a live plan there.
 * - With `wallet`, the wallet service runs beside the app (see wallet.ts), and its addresses go to it, as at the gateway.
 */
import type { Application } from "express";
import { createServer } from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { startTestPayment, type TestPayment } from "./payment.js";
import { stopTestUsers } from "./users.js";
import type { TestWallet } from "./wallet.js";

export type Role = "user" | "owner" | "admin";
export type Agent = ReturnType<typeof request.agent>;

export interface AccountInput {
  name?: string;
  email?: string;
  password?: string;
  role?: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  phone?: string;
  superAdmin?: boolean;
  /** Owners only. Defaults to true: an approved owner with a live subscription, so their stations are bookable and on the map. */
  subscribed?: boolean;
}

/** Gives an owner a live fixed plan in the subscription service: their paid month is still running. */
async function subscribeOwner(payment: TestPayment, ownerId: string): Promise<void> {
  const DAY = 24 * 60 * 60 * 1000;
  await payment.models.OwnerSubscription.create({
    ownerId,
    planType: "fixed",
    status: "active",
    pricing: { planVersion: 1, monthlyAmountPaise: 50_000 },
    paymentStatus: "paid",
    renewalStatus: "scheduled",
    startDate: new Date(Date.now() - DAY),
    expiryDate: new Date(Date.now() + 365 * DAY),
  });
}

let counter = 0;

export async function setupIntegration(dbName: string, options: { wallet?: boolean } = {}) {
  // Must be set before the app (and its config) is imported. An explicit MONGODB_URI wins, and is still checked by setup.ts.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;

  const payment = await startTestPayment();
  const walletService = options.wallet ? await (await import("./wallet.js")).startTestWallet() : undefined;
  const { default: App } = await import("../app.js");
  const { env } = await import("../shared/config/env.js");
  const { User } = await import("../modules/auth/models/user/user.model.js");
  const { accessTokenFor } = await import("./tokens.js");

  const server: Application = new App().app;
  let app: Application | ReturnType<typeof createServer> = server;
  if (walletService) {
    const { WALLET_PATHS } = await import("./wallet.js");
    app = createServer((req, res) => (WALLET_PATHS.test(req.url ?? "") ? walletService.handle(req, res) : void server(req, res)));
  }

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await walletService?.stop();
    await payment.stop();
    stopTestUsers();
  });

  /** A verified account saved straight to the database, as if it had already signed up. Returns its id and password. */
  async function createAccount(input: AccountInput = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const password = input.password ?? "correct horse 9";
    const user = await User.create({
      name: input.name ?? `Test ${role} ${counter}`,
      email: input.email ?? `${role}${counter}.${Date.now()}@example.test`,
      role,
      emailVerified: true,
      ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved", phone: input.phone ?? "9876543210" } : {}),
      ...(input.phone && role !== "owner" ? { phone: input.phone } : {}),
      ...(input.superAdmin ? { superAdmin: true } : {}),
    });
    if (role === "owner" && input.ownerStatus !== "pending" && input.ownerStatus !== "rejected" && input.subscribed !== false) await subscribeOwner(payment, user._id.toString());
    return { id: user._id.toString(), email: user.email, password, role };
  }

  /**
   * A Supertest agent that is signed in to this account, like a browser after the auth service set its cookie. The role in
   * the token is the one given; the server takes the role from the account. Admins name their session in the x-session-role header.
   */
  async function signIn(account: { id: string; role: Role }): Promise<Agent> {
    const agent = request.agent(app);
    agent.set("cookie", `ev_${account.role === "admin" ? "admin" : account.id}_access=${accessTokenFor(account.id, account.role)}`);
    if (account.role === "admin") agent.set("x-session-role", "admin");
    return agent;
  }

  /** Creates an account and signs it in. */
  async function signedIn(input: AccountInput = {}) {
    const account = await createAccount(input);
    return { account, agent: await signIn(account) };
  }

  return { app, env, createAccount, signIn, signedIn, payment, wallet: walletService as TestWallet };
}
