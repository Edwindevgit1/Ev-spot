/*
 * Shared setup for the integration tests: the real routes and a real, throwaway MongoDB.
 *
 *   const { app, createAccount, signIn } = await setupIntegration("evspot_auth_login_test");
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - The database is dropped before the file's tests and again after them, so no test data is left behind.
 * - Emails go to an in-memory mailer, so nothing is sent; `lastEmailTo` reads what would have been.
 */
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, expect } from "vitest";
import type { MemoryMailer } from "@/services/email";

export type Role = "user" | "owner" | "admin";

export async function setupIntegration(dbName: string) {
  // Must be set before the configuration is read. An explicit MONGODB_URI wins, and is still checked by setup.ts.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;

  const { createApp } = await import("./app");
  const { getEnv } = await import("@/config/env");
  const { getDependencies } = await import("@/config/dependencies");
  const { User } = await import("@/models/user/user.model");
  const { BcryptPasswordHasher } = await import("@/services/auth/bcryptPasswordHasher");

  const env = getEnv();
  const app = createApp();
  const hasher = new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS);
  const mailer = getDependencies().mailer as MemoryMailer;
  let counter = 0;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    app.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  /** A verified account saved straight to the database, as if it had already signed up. */
  async function createAccount(input: { role?: Role; blocked?: boolean; emailVerified?: boolean } = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const password = "correct horse 9";
    const user = await User.create({
      name: `Test ${role} ${counter}`,
      email: `${role}${counter}.${Date.now()}@example.test`,
      passwordHash: await hasher.hash(password),
      role,
      emailVerified: input.emailVerified ?? true,
      ...(role === "owner" ? { ownerStatus: "approved", phone: "9876543210" } : {}),
      ...(input.blocked ? { blocked: true } : {}),
    });
    return { id: user._id.toString(), email: user.email, password, role };
  }

  /** Signs in over HTTP and returns an agent that keeps the session cookies, like a browser. */
  async function signIn(account: { email: string; password: string; role: Role }) {
    const agent = request.agent(app);
    const res = await agent.post(account.role === "admin" ? "/auth/admin/login" : "/auth/login").send({ email: account.email, password: account.password });
    expect(res.status, `sign-in failed: ${JSON.stringify(res.body)}`).toBe(200);
    if (account.role === "admin") agent.set("x-session-role", "admin");
    return agent;
  }

  async function signedIn(input: { role?: Role } = {}) {
    const account = await createAccount(input);
    return { account, agent: await signIn(account) };
  }

  /** The newest email "sent" to this address. */
  const lastEmailTo = (email: string) => mailer.lastTo(email);

  return { app, env, mailer, createAccount, signIn, signedIn, lastEmailTo };
}
