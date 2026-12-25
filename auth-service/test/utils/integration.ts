/*
 * Shared setup for the integration tests: the real app, a real, throwaway MongoDB, and a stand-in for the user service
 * (fake-user-service.ts).
 *
 *   const { app, createAccount, signIn, User } = await setupIntegration("evspot_auth_login_test");
 *
 * - Each test file passes its own database name (ending in _test), so files can run side by side.
 * - The database is dropped before the file's tests and again after them, so no test data is left behind.
 * - Emails go to an in-memory mailer, so nothing is sent; `lastEmailTo` reads what would have been.
 * - `User` reads and changes accounts across both places they live: the person in the user service, the credentials here.
 */
import type { Server } from "node:http";
import { getConnectionToken, getModelToken } from "@nestjs/mongoose";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import mongoose, { type Connection, type Model } from "mongoose";
import request from "supertest";
import { afterAll, expect } from "vitest";
import { CredentialsSchemaClass } from "../../src/accounts/infrastructure/persistence/document/entities/credentials.schema";
import { PasswordHasher } from "../../src/auth/password-hasher";
import { TokenService } from "../../src/auth/token.service";
import type { AccountRecord } from "../../src/clients/user/user.client";
import type { AppConfig } from "../../src/config/app-config.type";
import { Mailer } from "../../src/mailer/mailer";
import type { MemoryMailer } from "../../src/mailer/memory.mailer";
import { PasswordResetSchemaClass } from "../../src/password-resets/infrastructure/persistence/document/entities/password-reset.schema";
import { PendingSignupSchemaClass } from "../../src/pending-signups/infrastructure/persistence/document/entities/pending-signup.schema";
import type { Role } from "../../src/roles/roles.enum";
import { SessionSchemaClass } from "../../src/sessions/infrastructure/persistence/document/entities/session.schema";
import { addressesOf } from "./addresses";
import { startFakeUserService } from "./fake-user-service";

export const SERVICE_KEY = "test-internal-service-key-test-internal";

export async function setupIntegration(dbName: string) {
  const users = await startFakeUserService(SERVICE_KEY);
  // An explicit MONGODB_URI wins, and is still checked by setup.ts.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = users.url;
  process.env.INTERNAL_SERVICE_KEY = SERVICE_KEY;

  // After the settings above: the configs read them when they are loaded.
  const { AppModule } = await import("../../src/app.module");
  const { APP_OPTIONS, configureApp } = await import("../../src/app.setup");
  const { AppLogger } = await import("../../src/logger/app-logger");
  const { default: appConfig } = await import("../../src/config/app.config");

  // Left over from a run that was stopped. Before the app starts, which builds the indexes.
  const before = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
  await before.dropDatabase();
  await before.close();

  const testingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const nest = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(nest);
  await nest.listen(0, "127.0.0.1");
  const app = nest.getHttpServer() as Server;
  const connection = nest.get<Connection>(getConnectionToken());
  const Credentials = nest.get<Model<CredentialsSchemaClass>>(getModelToken(CredentialsSchemaClass.name));
  const hasher = nest.get(PasswordHasher);
  const mailer = nest.get<MemoryMailer>(Mailer);
  let counter = 0;

  afterAll(async () => {
    await connection.dropDatabase();
    await nest.close();
    users.close();
  });

  type AccountView = AccountRecord & { _id: mongoose.Types.ObjectId; emailVerified: boolean };
  /** The account and its credentials, as one, like the service sees them. */
  const view = async (account: AccountRecord | undefined): Promise<AccountView | null> => {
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
    updateOne: async (filter: { email?: string; _id?: string }, set: Partial<Pick<AccountRecord, "role" | "blocked">>) => {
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

  return {
    app,
    /** Every address the service answers. */
    addresses: () => addressesOf(nest),
    connection,
    mailer,
    users,
    User,
    Credentials,
    PendingSignup: nest.get<Model<PendingSignupSchemaClass>>(getModelToken(PendingSignupSchemaClass.name)),
    PasswordReset: nest.get<Model<PasswordResetSchemaClass>>(getModelToken(PasswordResetSchemaClass.name)),
    Session: nest.get<Model<SessionSchemaClass>>(getModelToken(SessionSchemaClass.name)),
    tokenService: nest.get(TokenService),
    createAccount,
    signIn,
    signedIn,
    lastEmailTo,
  };
}
