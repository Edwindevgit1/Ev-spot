/*
 * Shared setup for the integration tests: the real app, a throwaway PostgreSQL database, and a stand-in for the user service
 * (who an account is).
 *
 *   const { app, nest, signedIn, internal } = await setupIntegration("evspot_wallet_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { EJSON, ObjectId } from "bson";
import request from "supertest";
import { afterAll } from "vitest";
import type { Account } from "../../src/clients/user/user.client";
import { startTestApp } from "./test-app";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./test-postgres";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
export const objectId = () => new ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";
export const SERVICE_KEY = "test-internal-service-key-test-internal";

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, Account>();
  const fakeUsers = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://users");
    const reply = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status === 200, data }));
    if (url.pathname === "/internal/users") return reply(200, { accounts: (url.searchParams.get("ids") ?? "").split(",").flatMap((id) => accounts.get(id) ?? []) });
    const account = accounts.get(url.pathname.replace("/internal/users/", ""));
    reply(account ? 200 : 404, { account });
  });

  // Before the app starts, which reads them.
  const database = testDatabaseUrl(dbName);
  process.env.DATABASE_URL = database;
  process.env.PAYMENTS_SIMULATED ??= "true";
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.INTERNAL_SERVICE_KEY = SERVICE_KEY;

  await createTestDatabase(database);
  const nest = await startTestApp();
  const app = nest.getHttpServer() as Server;

  afterAll(async () => {
    await nest.close();
    fakeUsers.close();
    await dropTestDatabase(database);
  });

  function signedIn(input: Partial<Account> = {}) {
    const role = input.role ?? "user";
    const account: Account = { id: objectId(), name: `Test ${role}`, email: `${objectId()}@example.test`, role, blocked: false, createdAt: new Date().toISOString(), ...input };
    accounts.set(account.id, account);
    const key = role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return { account, agent: request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key) };
  }

  /** One operation, as the booking and payment services call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = SERVICE_KEY, body?: unknown) {
    const sent = body ?? { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/wallet/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string }; fault?: unknown }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, nest, signedIn, internal };
}
