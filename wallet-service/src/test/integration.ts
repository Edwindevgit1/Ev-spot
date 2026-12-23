/*
 * Shared setup for the integration tests: the real routes, a throwaway PostgreSQL database, and a stand-in for the user service (who an
 * account is).
 *
 *   const { app, signedIn, internal } = await setupIntegration("evspot_wallet_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { EJSON, ObjectId } from "bson";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { closePool, createSchema } from "../config/db";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./testPostgres";
import type { IAccount } from "../interfaces/service/clients/IUserServiceClient";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
export const objectId = () => new ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, IAccount>();
  const fakeUsers = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://users");
    const reply = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status === 200, data }));
    if (url.pathname === "/internal/users") return reply(200, { accounts: (url.searchParams.get("ids") ?? "").split(",").flatMap((id) => accounts.get(id) ?? []) });
    const account = accounts.get(url.pathname.replace("/internal/users/", ""));
    reply(account ? 200 : 404, { account });
  });

  // Must be set before the configuration is read.
  const database = testDatabaseUrl(dbName);
  process.env.DATABASE_URL = database;
  process.env.PAYMENTS_SIMULATED ??= "true";
  process.env.USER_SERVICE_URL = await listen(fakeUsers);

  const { createApp } = await import("./app");
  const { getEnv } = await import("../config/env");
  const env = getEnv();
  const app = createApp();
  let url = "";

  beforeAll(async () => {
    await createTestDatabase(database);
    await createSchema();
    url = await listen(app);
  });
  afterAll(async () => {
    app.close();
    fakeUsers.close();
    await closePool();
    await dropTestDatabase(database);
  });

  function signedIn(input: Partial<IAccount> = {}) {
    const role = input.role ?? "user";
    const account: IAccount = { id: objectId(), name: `Test ${role}`, email: `${objectId()}@example.test`, role, blocked: false, createdAt: new Date().toISOString(), ...input };
    accounts.set(account.id, account);
    const key = role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return { account, agent: request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key) };
  }

  /** One operation, as the booking and payment services call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = env.INTERNAL_SERVICE_KEY, body?: unknown) {
    const sent = body ?? { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/wallet/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string }; fault?: unknown }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, env, url: () => url, signedIn, internal };
}
