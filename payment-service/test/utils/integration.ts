/*
 * Shared setup for the integration tests: this app and, beside it, the subscription service, over throwaway databases, and a
 * stand-in for the user service (who an account is).
 *
 *   const { app, signedIn, internal } = await setupIntegration("evspot_plan_test");
 *   const { app, wallet } = await setupIntegration("evspot_plan_test", { wallet: true });
 *
 * A plan address goes to the subscription service, as at the gateway. With `wallet`, the wallet service runs too.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ConfigService } from "@nestjs/config";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import type { Account } from "../../src/clients/user/user.client";
import type { AllConfigType } from "../../src/config/config.type";
import { addressesOf } from "./addresses";
import { fakeUsers, listen } from "./fake-users";
import { startTestSubscriptions, SUBSCRIPTION_PATHS, type TestSubscriptions } from "./subscription-service";
import { startTestApp } from "./test-app";
import { accessTokenFor } from "./tokens";
import { startTestWallet, type TestWallet, WALLET_PATHS } from "./wallet-service";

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

export interface AccountInput extends Partial<Account> {
  /** Owners only. Defaults to true for an approved owner: a live fixed plan. */
  subscribed?: boolean;
}

export async function setupIntegration(dbName: string, options: { wallet?: boolean } = {}) {
  const accounts = new Map<string, Account>();
  const users = fakeUsers(accounts);
  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.PAYMENTS_SIMULATED ??= "true";
  process.env.USER_SERVICE_URL = await listen(users);
  // These tests start on an empty database, as a new installation does.
  process.env.LEGACY_DATA = "none";
  process.env.WALLET_SERVICE_URL = "http://127.0.0.1:1";
  const wallet = options.wallet ? await startTestWallet() : undefined;
  const plans = (subscriptions = await startTestSubscriptions());

  // Left over from a run that was stopped. Before the app starts, which builds the indexes.
  await mongoose.connect(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  const nest = await startTestApp();
  await mongoose.syncIndexes();
  const config = nest.get<ConfigService<AllConfigType, true>>(ConfigService);
  const payments = config.get("payments", { infer: true });
  const { internalServiceKey } = config.get("clients", { infer: true });
  // The subscription service asks this one; it reads the address at its first request.
  const paymentServer = nest.getHttpServer() as Server;
  process.env.PAYMENT_SERVICE_URL = `http://127.0.0.1:${(paymentServer.address() as AddressInfo).port}`;
  const handle = nest.getHttpAdapter().getInstance() as unknown as (req: IncomingMessage, res: ServerResponse) => void;

  const app = createServer((req, res) => {
    const to = wallet && WALLET_PATHS.test(req.url ?? "") ? wallet.handle : SUBSCRIPTION_PATHS.test(req.url ?? "") ? plans.handle : handle;
    to(req, res);
  });
  const url = await listen(app);

  afterAll(async () => {
    app.close();
    users.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await nest.close();
    await wallet?.stop();
    await plans.stop();
  });

  async function createAccount({ subscribed, ...input }: AccountInput = {}): Promise<Account> {
    const role = input.role ?? "user";
    const account: Account = {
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
  async function signIn(account: Pick<Account, "id" | "role">): Promise<Agent> {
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

  /** One operation, as the booking and subscription services call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = internalServiceKey, body?: unknown) {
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

  return {
    app,
    url: () => url,
    /** The running app, for a test that calls one of its services directly. */
    nest,
    /** Every address the service answers. */
    addresses: () => addressesOf(nest),
    payments,
    accounts,
    createAccount,
    signIn,
    signedIn,
    internal,
    subscriptions: plans,
    wallet: wallet as TestWallet,
  };
}
