/*
 * Shared setup for the integration tests: the real routes of this service and, beside it, of the subscription service, over
 * throwaway databases, and stand-ins for the user service (who an account is) and the server (whether it still holds older
 * payments).
 *
 *   const { app, signedIn, server, internal } = await setupIntegration("evspot_plan_test");
 *   const { app, wallet } = await setupIntegration("evspot_plan_test", { wallet: true });
 *
 * A plan address goes to the subscription service, as at the gateway. With `wallet`, the wallet service runs too.
 */
import { createServer } from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import type { IAccount } from "../interfaces/service/clients/IUserServiceClient";
import { fakeUsers, listen } from "./fakeUsers";
import { startTestSubscriptions, SUBSCRIPTION_PATHS, type TestSubscriptions } from "./subscriptionService";
import { accessTokenFor } from "./tokens";
import { startTestWallet, type TestWallet, WALLET_PATHS } from "./wallet";

export type Role = "user" | "owner" | "admin";
export type Agent = ReturnType<typeof request.agent>;
export const objectId = () => new mongoose.Types.ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";
const DAY = 24 * 60 * 60 * 1000;

/** The subscription service of this test file, once setupIntegration has started it. */
let subscriptions: TestSubscriptions | undefined;

/** The subscription service's plans and subscriptions, for a test to set up and read. Call after setupIntegration. */
export const planData = (): Pick<TestSubscriptions, "SubscriptionPlan" | "OwnerSubscription" | "SubscriptionRepository"> => subscriptions!;

/** Gives an owner a live fixed plan: their paid month is still running. */
export async function subscribeOwner(ownerId: string): Promise<void> {
  await subscriptions!.OwnerSubscription.create({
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

export interface AccountInput extends Partial<IAccount> {
  /** Owners only. Defaults to true for an approved owner: a live fixed plan. */
  subscribed?: boolean;
}

export async function setupIntegration(dbName: string, options: { wallet?: boolean } = {}) {
  const accounts = new Map<string, IAccount>();
  const users = fakeUsers(accounts);
  /** The stand-in server: how many plan records it says it still holds from before. */
  const server = { olderRecords: 0, down: false, asked: 0 };
  const fakeServer = createServer((req, res) => {
    server.asked += 1;
    req.resume();
    if (server.down) return void res.writeHead(503).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result: server.olderRecords }));
  });

  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.PAYMENTS_SIMULATED ??= "true";
  process.env.USER_SERVICE_URL = await listen(users);
  process.env.SERVER_URL = await listen(fakeServer);
  process.env.WALLET_SERVICE_URL = "http://127.0.0.1:1";
  const wallet = options.wallet ? await startTestWallet() : undefined;
  const plans = (subscriptions = await startTestSubscriptions());

  const { handle } = await import("./app");
  const { getEnv } = await import("../config/env");
  const env = getEnv();
  const app = createServer((req, res) => {
    const to = wallet && WALLET_PATHS.test(req.url ?? "") ? wallet.handle : SUBSCRIPTION_PATHS.test(req.url ?? "") ? plans.handle : handle;
    to(req, res);
  });
  const paymentApp = createServer(handle);
  // The subscription service asks this one; its settings are read at its first request.
  process.env.PAYMENT_SERVICE_URL = await listen(paymentApp);
  let url = "";

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    url = await listen(app);
  });
  afterAll(async () => {
    app.close();
    paymentApp.close();
    users.close();
    fakeServer.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await wallet?.stop();
    await plans.stop();
  });

  async function createAccount({ subscribed, ...input }: AccountInput = {}): Promise<IAccount> {
    const role = input.role ?? "user";
    const account: IAccount = {
      id: objectId(),
      name: `Test ${role}`,
      email: `${objectId()}@example.test`,
      blocked: false,
      createdAt: new Date().toISOString(),
      ...input,
      role,
      ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved" } : {}),
    };
    accounts.set(account.id, account);
    if (role === "owner" && account.ownerStatus === "approved" && subscribed !== false) await subscribeOwner(account.id);
    return account;
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  async function signIn(account: Pick<IAccount, "id" | "role">): Promise<Agent> {
    const key = account.role === "admin" ? "admin" : account.id;
    return request
      .agent(app)
      .set("cookie", `ev_${key}_access=${accessTokenFor(account.id, account.role as Role)}`)
      .set("x-session-role", key);
  }

  async function signedIn(input: AccountInput = {}) {
    const account = await createAccount(input);
    return { account, agent: await signIn(account) };
  }

  /** One operation, as the booking service and the server call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = env.INTERNAL_SERVICE_KEY, body?: unknown) {
    const { EJSON } = mongoose.mongo.BSON;
    const sent = body ?? { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/payment/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string }; fault?: unknown }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, env, url: () => url, accounts, server, createAccount, signIn, signedIn, internal, subscriptions: plans, wallet: wallet as TestWallet };
}
