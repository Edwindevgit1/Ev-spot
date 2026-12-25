/*
 * Shared setup for the integration tests: this service behind one address with those it works with (see app.ts), each over
 * a throwaway database of its own.
 *
 *   const { app, createAccount, signIn } = await setupIntegration("evspot_booking_x_test");
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - Signing in belongs to the auth service, which is not running here: `signIn` makes the session cookie itself.
 * - test/utils/test-app.ts refuses any database that is not a local *_test one.
 */
import type { Types } from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./test-postgres";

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
  /** Owners only. Defaults to true: an approved owner with a live subscription, so their stations are bookable. */
  subscribed?: boolean;
}

/**
 * Gives an owner a live fixed subscription (paid month still running). A fixed plan leaves the commission service out,
 * so the wallet amounts in a test stay exact.
 */
export async function subscribeOwner(ownerId: string | Types.ObjectId): Promise<void> {
  const { payment } = await import("./core-setup");
  const { OwnerSubscription } = payment.models;
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  await OwnerSubscription.create({
    ownerId: ownerId.toString(),
    planType: "fixed",
    status: "active",
    pricing: { planVersion: 1, monthlyAmountPaise: 50_000 },
    paymentStatus: "paid",
    renewalStatus: "scheduled",
    startDate: new Date(now - DAY),
    expiryDate: new Date(now + 365 * DAY),
  });
}

let counter = 0;

export async function setupIntegration(dbName: string) {
  const database = testDatabaseUrl(dbName);

  const { createApp } = await import("./app");
  const { env } = await import("./env");
  // First the others: they set their own database while they start, and this service reads their addresses when it does.
  const { core } = await import("./core-setup");
  const { startTestApp } = await import("./test-app");
  const { accessTokenFor } = await import("./tokens");

  await createTestDatabase(database);
  process.env.DATABASE_URL = database;
  const booking = await startTestApp();
  const app = createApp(booking);
  afterAll(async () => {
    await booking.close();
    await dropTestDatabase(database);
  });

  /** A verified account saved straight to the user service's model, as if it had already signed up. */
  async function createAccount(input: AccountInput = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const password = input.password ?? "correct horse 9";
    const user = await core.User.create({
      name: input.name ?? `Test ${role} ${counter}`,
      email: input.email ?? `${role}${counter}.${Date.now()}@example.test`,
      role,
      emailVerified: true,
      ...(role === "owner" ? { ownerStatus: input.ownerStatus ?? "approved", phone: input.phone ?? "9876543210" } : {}),
      ...(input.phone && role !== "owner" ? { phone: input.phone } : {}),
      ...(input.superAdmin ? { superAdmin: true } : {}),
    });
    if (role === "owner" && input.ownerStatus !== "pending" && input.ownerStatus !== "rejected" && input.subscribed !== false) await subscribeOwner(user._id);
    return { id: user._id.toString(), email: user.email, password, role };
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  async function signIn(account: { id: string; role: Role }): Promise<Agent> {
    const agent = request.agent(app);
    agent.set("cookie", `ev_${account.role === "admin" ? "admin" : account.id}_access=${accessTokenFor(account.id, account.role)}`);
    if (account.role === "admin") agent.set("x-session-role", "admin");
    return agent;
  }

  /** Creates an account and signs it in. */
  async function signedIn(input: AccountInput = {}) {
    const account = await createAccount(input);
    return { account, agent: await signIn(account) };
  }

  return { app, booking, env, createAccount, signIn, signedIn };
}
