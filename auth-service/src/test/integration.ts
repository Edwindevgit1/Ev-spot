/*
 * Shared setup for the integration tests: the real routes, a real, throwaway MongoDB, and a stand-in for the user service
 * (fakeUserService.ts).
 *
 *   const { app, createAccount, signIn, User } = await setupIntegration("evspot_auth_login_test");
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - The database is dropped before the file's tests and again after them, so no test data is left behind.
 * - Emails go to an in-memory mailer, so nothing is sent; `lastEmailTo` reads what would have been.
 * - `User` reads and changes accounts across both places they live: the person in the user service, the credentials here.
 */
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, expect } from "vitest";
import type { IAccountDTO } from "@/dtos/account.dto";
import type { MemoryMailer } from "@/services/email";
import { startFakeUserService } from "./fakeUserService";

export type Role = "user" | "owner" | "admin";

export async function setupIntegration(dbName: string) {
  // Must be set before the configuration is read. An explicit MONGODB_URI wins, and is still checked by setup.ts.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  const { getEnv } = await import("@/config/env");
  const users = await startFakeUserService(() => getEnv().INTERNAL_SERVICE_KEY);
  process.env.USER_SERVICE_URL = users.url;

  const { createApp } = await import("./app");
  const { getDependencies } = await import("@/config/dependencies");
  const { Credentials } = await import("@/models/credentials/credentials.model");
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
    users.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  type AccountView = IAccountDTO & { _id: mongoose.Types.ObjectId; emailVerified: boolean };
  /** The account and its credentials, as one, like the service sees them. */
  const view = async (account: IAccountDTO | undefined): Promise<AccountView | null> => {
    const credentials = account ? await Credentials.findById(account.id) : null;
    return account && credentials ? { ...account, _id: new mongoose.Types.ObjectId(account.id), emailVerified: credentials.emailVerified } : null;
  };
  const find = (filter: { email?: string; _id?: string }) => (filter._id ? users.accounts.get(String(filter._id)) : users.byEmail(filter.email ?? ""));

  /** Accounts across both services, for tests that check or change one. */
  const User = {
    findOne: async (filter: { email: string }) => await view(find(filter)),
    exists: async (filter: { email: string }) => ((await view(find(filter))) ? { _id: find(filter)!.id } : null),
    /** As if the account had signed up and entered its code. */
    create: async (input: {
      name: string;
      email: string;
      password?: string;
      role: Role;
      ownerStatus?: "approved";
      phone?: string;
      blocked?: boolean;
      superAdmin?: boolean;
      emailVerified?: boolean;
    }) => {
      const account = users.add(input);
      await Credentials.create({ _id: account.id, email: account.email, passwordHash: await hasher.hash(input.password ?? "correct horse 9"), emailVerified: input.emailVerified ?? true });
      return account;
    },
    /** What an admin changes in the user service: role, block. */
    updateOne: async (filter: { email?: string; _id?: string }, set: Partial<Pick<IAccountDTO, "role" | "blocked">>) => {
      const account = find(filter);
      if (account) Object.assign(account, set);
    },
  };

  /** A verified account, as if it had already signed up. */
  async function createAccount(input: { role?: Role; blocked?: boolean; emailVerified?: boolean } = {}) {
    counter += 1;
    const role = input.role ?? "user";
    const password = "correct horse 9";
    const account = await User.create({
      name: `Test ${role} ${counter}`,
      email: `${role}${counter}.${Date.now()}@example.test`,
      password,
      role,
      ...(role === "owner" ? { ownerStatus: "approved" as const, phone: "9876543210" } : {}),
      ...(input.blocked ? { blocked: true } : {}),
      emailVerified: input.emailVerified ?? true,
    });
    return { id: account.id, email: account.email, password, role };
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

  return { app, env, mailer, users, User, Credentials, createAccount, signIn, signedIn, lastEmailTo };
}
