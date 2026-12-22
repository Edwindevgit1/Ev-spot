/*
 * Shared setup for the integration tests: the real routes, a throwaway MongoDB, and stand-ins for the user service (who an
 * account is) and the server (whether it still holds older wallets).
 *
 *   const { app, signedIn, server, internal } = await setupIntegration("evspot_wallet_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import type { IAccount } from "../interfaces/service/clients/IUserServiceClient";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
export const objectId = () => new mongoose.Types.ObjectId().toString();
export const KEY_HEADER = "x-evspot-service-key";

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, IAccount>();
  const fakeUsers = createServer((req, res) => {
    const account = accounts.get((req.url ?? "").replace("/internal/users/", ""));
    res.writeHead(account ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ success: !!account, data: { account } }));
  });
  /** The stand-in server: how many wallets it says it still holds from before. */
  const server = { olderWallets: 0, down: false, asked: 0 };
  const fakeServer = createServer((req, res) => {
    server.asked += 1;
    req.resume();
    if (server.down) return void res.writeHead(503).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result: server.olderWallets }));
  });

  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.PAYMENTS_SIMULATED ??= "true";
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.SERVER_URL = await listen(fakeServer);

  const { createApp } = await import("./app");
  const { getEnv } = await import("../config/env");
  const env = getEnv();
  const app = createApp();
  let url = "";

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    url = await listen(app);
  });
  afterAll(async () => {
    app.close();
    fakeUsers.close();
    fakeServer.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  function signedIn(input: Partial<IAccount> = {}) {
    const role = input.role ?? "user";
    const account: IAccount = { id: objectId(), name: `Test ${role}`, email: `${objectId()}@example.test`, role, blocked: false, createdAt: new Date().toISOString(), ...input };
    accounts.set(account.id, account);
    const key = role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return { account, agent: request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key) };
  }

  /** One operation, as the booking service and the server call it: Extended JSON both ways. */
  async function internal(operation: string, args: unknown[] = [], key: string = env.INTERNAL_SERVICE_KEY, body?: unknown) {
    const { EJSON } = mongoose.mongo.BSON;
    const sent = body ?? { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) };
    const res = await request(app)
      .post(`/internal/wallet/${operation}`)
      .set(KEY_HEADER, key)
      .set("content-type", "application/json")
      .send(EJSON.stringify(sent as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }));
    const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string }; fault?: unknown }) : undefined;
    return { status: res.status, code: res.body?.code as string | undefined, answer };
  }

  return { app, env, url: () => url, server, signedIn, internal };
}
