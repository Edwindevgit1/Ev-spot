/*
 * Shared setup for the integration tests: the real app, a throwaway MongoDB, and a stand-in for the user service that
 * answers whether an account exists and is blocked.
 *
 *   const { app, signedIn, users } = await setupIntegration("evspot_notification_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { getConnectionToken, getModelToken } from "@nestjs/mongoose";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import jwt from "jsonwebtoken";
import mongoose, { type Connection, type Model } from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import type { AppConfig } from "../../src/config/app-config.type";
import { LiveHub } from "../../src/live/live-hub.service";
import { Mailer } from "../../src/mailer/mailer";
import type { MemoryMailer } from "../../src/mailer/memory.mailer";
import { NotificationSchemaClass } from "../../src/notifications/infrastructure/persistence/document/entities/notification.schema";
import { NotificationRepository } from "../../src/notifications/infrastructure/persistence/notification.repository";
import { addressesOf } from "./addresses";

const SERVICE_KEY = "test-internal-service-key-test-internal";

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

  afterAll(async () => {
    await connection.dropDatabase();
    await nest.close();
    fake.close();
  });

  /** A driver the user service knows, and a Supertest agent signed in as them. */
  function signedIn(input: { blocked?: boolean } = {}) {
    const id = new mongoose.Types.ObjectId().toString();
    accounts.set(id, { blocked: !!input.blocked });
    const token = jwt.sign({ role: "user" }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: id, expiresIn: "15m" });
    return { id, agent: request.agent(app).set("cookie", `ev_${id}_access=${token}`).set("x-session-role", id) };
  }

  const internal = (path: string, body: object, key: string = SERVICE_KEY) => request(app).post(path).set("x-evspot-service-key", key).send(body);

  return {
    app,
    /** Every address the service answers. */
    addresses: () => addressesOf(nest),
    connection,
    users,
    mailer: nest.get<MemoryMailer>(Mailer),
    liveHub: nest.get(LiveHub),
    notificationModel: nest.get<Model<NotificationSchemaClass>>(getModelToken(NotificationSchemaClass.name)),
    notificationRepository: nest.get(NotificationRepository),
    signedIn,
    internal,
  };
}
