/*
 * Shared setup for Supertest integration tests: the real Express app and a real, throwaway MongoDB.
 *
 *   const { app, createAccount, signIn } = await setupIntegration("evspot_car_test");
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - The database is dropped before the file's tests and again after them, so no test data is left behind.
 * - Emails go to an in-memory mailer (NODE_ENV=test), so nothing is sent; `lastEmailTo` reads what would have been.
 * - src/test/setup.ts refuses any database that is not a local *_test one.
 */
import type { Application } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, expect } from "vitest";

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
}

let counter = 0;

export async function setupIntegration(dbName: string) {
  // Must be set before the app (and its config) is imported. An explicit MONGODB_URI wins, and is still checked by setup.ts.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;

  const { default: App } = await import("../app.js");
  const { env } = await import("../shared/config/env.js");
  const { User } = await import("../modules/auth/models/user/user.model.js");
  const { BcryptPasswordHasher } = await import("../modules/auth/services/auth/bcryptPasswordHasher.js");
  const { mailer } = await import("../shared/config/dependencies.js");

  const app: Application = new App().app;
  const hasher = new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS);

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  /** A verified account saved straight to the database, as if it had already signed up. Returns its id and password. */
  async function createAccount(input: AccountInput = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const password = input.password ?? "correct horse 9";
    const user = await User.create({
      name: input.name ?? `Test ${role} ${counter}`,
      email: input.email ?? `${role}${counter}.${Date.now()}@example.test`,
      passwordHash: await hasher.hash(password),
      role,
      emailVerified: true,
      ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved", phone: input.phone ?? "9876543210" } : {}),
      ...(input.phone && role !== "owner" ? { phone: input.phone } : {}),
      ...(input.superAdmin ? { superAdmin: true } : {}),
    });
    return { id: user._id.toString(), email: user.email, password, role };
  }

  /**
   * Signs in through the real login endpoint and returns a Supertest agent that keeps the session cookies, like a browser.
   * Admins use their own login, and name their session in the x-session-role header on every request.
   */
  async function signIn(account: { email: string; password: string; role: Role }): Promise<Agent> {
    const agent = request.agent(app);
    const path = account.role === "admin" ? "/auth/admin/login" : "/auth/login";
    const res = await agent.post(path).send({ email: account.email, password: account.password });
    expect(res.status, `sign-in failed: ${JSON.stringify(res.body)}`).toBe(200);
    if (account.role === "admin") agent.set("x-session-role", "admin");
    return agent;
  }

  /** Creates an account and signs it in. */
  async function signedIn(input: AccountInput = {}) {
    const account = await createAccount(input);
    return { account, agent: await signIn(account) };
  }

  /** The newest email the app "sent" to this address. */
  const lastEmailTo = (email: string) => mailer.lastTo?.(email);

  return { app, env, createAccount, signIn, signedIn, lastEmailTo };
}
