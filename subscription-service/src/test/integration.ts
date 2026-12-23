/*
 * Shared setup for the integration tests: the real routes over a throwaway database, and stand-ins for the user service (who
 * an account is), the payment service (the money of a plan) and the server (whether it still holds older plans).
 *
 *   const { app, signedIn, payments, internal } = await setupIntegration("evspot_plan_test");
 */
import { createServer } from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import type { IAccount } from "../interfaces/service/clients/IUserServiceClient";
import { fakeUsers, listen } from "./fakeUsers";
import { accessTokenFor } from "./tokens";

export type Role = "user" | "owner" | "admin";
export type Agent = ReturnType<typeof request.agent>;
export const objectId = () => new mongoose.Types.ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";
export const DAY = 24 * 60 * 60 * 1000;

const NO_MONEY = {
  revenue: { live: { totalPaise: 0, count: 0 }, simulated: { totalPaise: 0, count: 0 }, unclassified: { totalPaise: 0, count: 0 } },
  commission: {
    live: { grossPaise: 0, commissionPaise: 0, count: 0 },
    simulated: { grossPaise: 0, commissionPaise: 0, count: 0 },
    unclassified: { grossPaise: 0, commissionPaise: 0, count: 0 },
  },
};

/** The payment service and the server as this one calls them: POST with Extended JSON, answered from what a test set here. */
function fakeOthers() {
  const state = {
    paymentsDown: false,
    serverDown: false,
    /** Plan records each says it still holds from before. */
    inPayments: 0,
    inServer: 0,
    openPayment: null as object | null,
    history: [] as object[],
    totals: structuredClone(NO_MONEY),
    /** Every call made of the payment service, in order. */
    calls: [] as { operation: string; args: unknown[] }[],
  };
  const server = (answer: (path: string, args: unknown[]) => unknown, down: () => boolean) =>
    createServer((req, res) => {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        if (down()) return void res.writeHead(503).end();
        const sent = body ? (mongoose.mongo.BSON.EJSON.parse(body) as { count: number; args: Record<string, unknown> }) : { count: 0, args: {} };
        const result = answer(
          req.url ?? "",
          Array.from({ length: sent.count }, (_, i) => sent.args[String(i)]),
        );
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result }));
      });
    });
  return {
    state,
    payments: server(
      (path, args) => {
        const operation = path.split("/").pop()!;
        state.calls.push({ operation, args });
        if (operation === "payments.view") return { openPayment: state.openPayment, testPaymentsEnabled: true, paymentsConfigured: true };
        if (operation === "payments.list") return state.history;
        if (operation === "figures.totals") return state.totals;
        if (operation === "plans.legacyCount") return state.inPayments;
        return null;
      },
      () => state.paymentsDown,
    ),
    server: server(
      () => state.inServer,
      () => state.serverDown,
    ),
  };
}

export interface AccountInput extends Partial<IAccount> {
  role?: Role;
}

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, IAccount>();
  const users = fakeUsers(accounts);
  const others = fakeOthers();

  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = await listen(users);
  process.env.PAYMENT_SERVICE_URL = await listen(others.payments);
  process.env.SERVER_URL = await listen(others.server);

  const { handle } = await import("./app");
  const { getEnv } = await import("../config/env");
  const env = getEnv();
  const app = createServer(handle);

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
  });
  afterAll(async () => {
    app.close();
    users.close();
    others.payments.close();
    others.server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  function createAccount(input: AccountInput = {}): IAccount {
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
    return account;
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  function signedIn(input: AccountInput = {}) {
    const account = createAccount(input);
    const key = account.role === "admin" ? "admin" : account.id;
    const agent: Agent = request
      .agent(app)
      .set("cookie", `ev_${key}_access=${accessTokenFor(account.id, account.role as Role)}`)
      .set("x-session-role", key);
    return { account, agent };
  }

  /** One operation, as the payment service, the booking service and the server call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = env.INTERNAL_SERVICE_KEY) {
    const { EJSON } = mongoose.mongo.BSON;
    const sent = { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/subscription/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string } }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, env, accounts, others: others.state, createAccount, signedIn, internal };
}
