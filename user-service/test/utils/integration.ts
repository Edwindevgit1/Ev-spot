/*
 * Shared setup for the integration tests: the real app, a throwaway MongoDB, and fakes for the auth service and the
 * notification service (see fakes.ts).
 *
 *   const { app, createAccount, signedIn, auth, notifications, User } = await setupIntegration("evspot_user_admin_test");
 */
import type { Server } from "node:http";
import { getConnectionToken, getModelToken } from "@nestjs/mongoose";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import jwt from "jsonwebtoken";
import mongoose, { type Connection, type Model } from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import { AccountNoticesRetryService } from "../../src/account-notices/account-notices-retry.service";
import { AccountNoticesService } from "../../src/account-notices/account-notices.service";
import { CarSchemaClass } from "../../src/cars/infrastructure/persistence/document/entities/car.schema";
import type { AppConfig } from "../../src/config/app-config.type";
import type { Role } from "../../src/roles/roles.enum";
import { UserSchemaClass } from "../../src/users/infrastructure/persistence/document/entities/user.schema";
import { UserRepository } from "../../src/users/infrastructure/persistence/user.repository";
import { addressesOf } from "./addresses";
import { startFakeAuth, startFakeNotifications } from "./fakes";

export const SERVICE_KEY = "test-internal-service-key-test-internal";

export async function setupIntegration(dbName: string) {
  const auth = await startFakeAuth();
  const notifications = await startFakeNotifications();
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.AUTH_SERVICE_URL = auth.url;
  process.env.NOTIFICATION_SERVICE_URL = notifications.url;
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

  // The tests say themselves when undelivered notices are sent again.
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AccountNoticesRetryService)
    .useValue({})
    .compile();
  const nest = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(nest);
  await nest.listen(0, "127.0.0.1");
  const app = nest.getHttpServer() as Server;
  const connection = nest.get<Connection>(getConnectionToken());
  const User = nest.get<Model<UserSchemaClass>>(getModelToken(UserSchemaClass.name));
  const Car = nest.get<Model<CarSchemaClass>>(getModelToken(CarSchemaClass.name));
  let counter = 0;

  afterAll(async () => {
    await connection.dropDatabase();
    await nest.close();
    auth.close();
    notifications.close();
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
    const token = jwt.sign({ role: account.role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key);
  }

  async function signedIn(input: Parameters<typeof createAccount>[0] = {}) {
    const account = await createAccount(input);
    return { account, agent: signIn(account) };
  }

  /** The titles of what one person has been told, oldest first. */
  const told = (id: string) => notifications.state.received.filter((n) => n.userId === id).map((n) => n.title);

  return {
    app,
    /** Every address the service answers. */
    addresses: () => addressesOf(nest),
    connection,
    auth,
    notifications,
    User,
    Car,
    accountNotices: nest.get(AccountNoticesService),
    userRepository: nest.get(UserRepository),
    createAccount,
    signIn,
    signedIn,
    told,
  };
}
