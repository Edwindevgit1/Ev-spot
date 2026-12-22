/*
 * Shared setup for the integration tests: the real routes, a throwaway MongoDB, and a stand-in for the user service that
 * answers whether an account exists and is blocked.
 *
 *   const { app, signedIn, users } = await setupIntegration("evspot_notification_test");
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import type { MemoryMailer } from "@/services/email/memory.mailer";

export async function setupIntegration(dbName: string) {
  /** Accounts the stand-in user service knows, by id, with whether they are blocked. */
  const accounts = new Map<string, { blocked: boolean }>();
  const users = { accounts, down: false };
  const fake = createServer((req, res) => {
    const id = /^\/internal\/users\/(\w+)$/.exec(req.url ?? "")?.[1];
    const account = id ? accounts.get(id) : undefined;
    if (users.down) return res.writeHead(503).end("{}");
    if (!account) return res.writeHead(404).end("{}");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ success: true, data: { account: { id, ...account } } }));
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;

  const { createApp } = await import("./app");
  const { getEnv } = await import("@/config/env");
  const { getDependencies } = await import("@/config/dependencies");
  const env = getEnv();
  const app = createApp();
  const mailer = getDependencies().mailer as MemoryMailer;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    app.close();
    fake.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  /** A driver the user service knows, and a Supertest agent signed in as them. */
  function signedIn(input: { blocked?: boolean } = {}) {
    const id = new mongoose.Types.ObjectId().toString();
    accounts.set(id, { blocked: !!input.blocked });
    const token = jwt.sign({ role: "user" }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: id, expiresIn: "15m" });
    return { id, agent: request.agent(app).set("cookie", `ev_${id}_access=${token}`).set("x-session-role", id) };
  }

  const internal = (path: string, body: object, key: string = env.INTERNAL_SERVICE_KEY) => request(app).post(path).set("x-evspot-service-key", key).send(body);

  return { app, env, users, mailer, signedIn, internal };
}
