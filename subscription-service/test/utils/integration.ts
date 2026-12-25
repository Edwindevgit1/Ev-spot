/*
 * Shared setup for the integration tests: the real app over a throwaway database, and stand-ins for the user service (who
 * an account is) and the payment service (the money of a plan).
 *
 *   const { app, nest, signedIn, others, internal } = await setupIntegration("evspot_plan_test");
 */
import { createServer, type Server } from "node:http";
import { EJSON, ObjectId } from "bson";
import request from "supertest";
import { afterAll } from "vitest";
import type { Account } from "../../src/clients/user/user.client";
import { fakeUsers, listen } from "./fake-users";
import { startTestApp } from "./test-app";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./test-postgres";
import { accessTokenFor } from "./tokens";

export type Role = "user" | "owner" | "admin";
export type Agent = ReturnType<typeof request.agent>;
export const objectId = () => new ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";
export const SERVICE_KEY = "test-internal-service-key-test-internal";
export const DAY = 24 * 60 * 60 * 1000;

const NO_MONEY = {
  revenue: { live: { totalPaise: 0, count: 0 }, simulated: { totalPaise: 0, count: 0 }, unclassified: { totalPaise: 0, count: 0 } },
  commission: {
    live: { grossPaise: 0, commissionPaise: 0, count: 0 },
    simulated: { grossPaise: 0, commissionPaise: 0, count: 0 },
    unclassified: { grossPaise: 0, commissionPaise: 0, count: 0 },
  },
};

/** The payment service as this one calls it: POST with Extended JSON, answered from what a test set here. */
function fakeOthers() {
  const state = {
    paymentsDown: false,
    /** Plan records it says it still holds itself, from before this service existed. */
    inPayments: 0,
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
        const sent = body ? (EJSON.parse(body) as { count: number; args: Record<string, unknown> }) : { count: 0, args: {} };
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
  };
}

export interface AccountInput extends Partial<Account> {
  role?: Role;
}

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, Account>();
  const users = fakeUsers(accounts);
  const others = fakeOthers();

  // Before the app starts, which reads them.
  const database = testDatabaseUrl(dbName);
  process.env.DATABASE_URL = database;
  process.env.USER_SERVICE_URL = await listen(users);
  process.env.PAYMENT_SERVICE_URL = await listen(others.payments);
  process.env.INTERNAL_SERVICE_KEY = SERVICE_KEY;
  // These tests start on an empty database, as a new installation does.
  process.env.LEGACY_DATA = "none";

  await createTestDatabase(database);
  const nest = await startTestApp();
  const app = nest.getHttpServer() as Server;

  afterAll(async () => {
    await nest.close();
    users.close();
    others.payments.close();
    await dropTestDatabase(database);
  });

  function createAccount(input: AccountInput = {}): Account {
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

  /** One operation, as the payment, booking and station services call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = SERVICE_KEY) {
    const sent = { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/subscription/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string } }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, nest, accounts, others: others.state, createAccount, signedIn, internal };
}
