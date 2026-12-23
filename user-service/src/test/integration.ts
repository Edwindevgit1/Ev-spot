/*
 * Shared setup for the integration tests: the real routes, a throwaway MongoDB, and fakes for the auth service and the
 * notification service (see fakes.ts).
 *
 *   const { app, createAccount, signedIn, auth, notifications } = await setupIntegration("evspot_user_admin_test");
 */
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { startFakeAuth, startFakeNotifications } from "./fakes";

export type Role = "user" | "owner" | "admin";

export async function setupIntegration(dbName: string) {
  const auth = await startFakeAuth();
  const notifications = await startFakeNotifications();
  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.AUTH_SERVICE_URL = auth.url;
  process.env.NOTIFICATION_SERVICE_URL = notifications.url;

  const { createApp } = await import("./app");
  const { getEnv } = await import("@/config/env");
  const { User } = await import("@/models/user/user.model");

  const env = getEnv();
  const app = createApp();
  let counter = 0;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    app.close();
    auth.close();
    notifications.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  /** An account saved straight to the database, with a password in the fake auth service. */
  async function createAccount(input: { role?: Role; superAdmin?: boolean; ownerStatus?: "pending" | "approved" | "rejected"; blocked?: boolean; phone?: string; hasPassword?: boolean } = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const user = await User.create({
      name: `Test ${role} ${counter}`,
      email: `${role}${counter}.${Date.now()}@example.test`,
      role,
      emailVerified: true,
      // Saved as an account that has been told everything so far, as one created through the routes would be.
      syncedVersion: 1,
      noticed: { role, blocked: !!input.blocked, ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved" } : {}) },
      ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved", phone: input.phone ?? "9876543210" } : {}),
      ...(input.phone && role !== "owner" ? { phone: input.phone } : {}),
      ...(input.superAdmin ? { superAdmin: true } : {}),
      ...(input.blocked ? { blocked: true } : {}),
    });
    const id = user._id.toString();
    auth.state.credentials.set(id, { hasPassword: input.hasPassword ?? true, emailVerified: true });
    return { id, email: user.email, role };
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  function signIn(account: { id: string; role: Role }) {
    const key = account.role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role: account.role }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key);
  }

  async function signedIn(input: Parameters<typeof createAccount>[0] = {}) {
    const account = await createAccount(input);
    return { account, agent: signIn(account) };
  }

  /** The titles of what one person has been told, oldest first. */
  const told = (id: string) => notifications.state.received.filter((n) => n.userId === id).map((n) => n.title);

  return { app, env, auth, notifications, createAccount, signIn, signedIn, told };
}
