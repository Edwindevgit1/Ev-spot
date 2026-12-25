/*
 * Shared setup for the integration tests: the real app, a throwaway MongoDB, and stand-ins for the services this one
 * calls: the user service (accounts and drivers' cars), the subscription service (which owners have a live plan) and the
 * notification service (which takes what owners are told).
 *
 *   const { app, signedIn, told } = await setupIntegration("evspot_station_test");
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { getConnectionToken, getModelToken } from "@nestjs/mongoose";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import jwt from "jsonwebtoken";
import mongoose, { type Connection, type Model } from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import type { Notice } from "../../src/clients/notification/notification.client";
import type { Account, Car } from "../../src/clients/user/user.client";
import type { AppConfig } from "../../src/config/app-config.type";
import { FavoriteStationSchemaClass } from "../../src/favorites/infrastructure/persistence/document/entities/favorite-station.schema";
import { RateLimitService } from "../../src/rate-limit/rate-limit.service";
import { StationNoticesRetryService } from "../../src/station-notices/station-notices-retry.service";
import { StationNoticesService } from "../../src/station-notices/station-notices.service";
import { StationSchemaClass } from "../../src/stations/infrastructure/persistence/document/entities/station.schema";
import { addressesOf } from "./addresses";

export const SERVICE_KEY = "test-internal-service-key-test-internal";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
const body = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let text = "";
    req.on("data", (c: Buffer) => (text += c.toString()));
    req.on("end", () => resolve(text));
  });
const json = (res: ServerResponse, status: number, value: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

export async function setupIntegration(dbName: string, settings: Record<string, string> = {}) {
  /** Accounts the stand-in user service knows, by id, and each driver's cars. */
  const accounts = new Map<string, Account>();
  const cars = new Map<string, Car & { userId: string }>();
  const users = { accounts, cars, down: false };
  const fakeUsers = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://users.test");
    const answer = (status: number, data: object = {}) => json(res, status, { success: status < 300, data });
    if (users.down) return answer(503);
    if (url.pathname === "/internal/users") {
      if (url.searchParams.get("role") === "owner") return answer(200, { accounts: [...accounts.values()].filter((a) => a.role === "owner") });
      return answer(200, { accounts: (url.searchParams.get("ids") ?? "").split(",").flatMap((id) => accounts.get(id) ?? []) });
    }
    const [, , , userId, kind, carId] = url.pathname.split("/");
    if (kind === "cars") {
      const car = cars.get(carId ?? "");
      return car && car.userId === userId ? answer(200, { car }) : answer(404);
    }
    const account = accounts.get(userId ?? "");
    return account ? answer(200, { account }) : answer(404);
  });

  /** Owners with a live plan, as the stand-in subscription service sees them. */
  const plans = { live: new Set<string>(), down: false };
  const fakePlans = createServer((req, res) => {
    void body(req).then((text) => {
      if (plans.down) return json(res, 503, {});
      if (req.url === "/internal/subscription/subscriptions.liveOwners") {
        return json(res, 200, { ok: true, result: [...plans.live].map((id) => ({ ownerId: { $oid: id }, expiresAt: null })) });
      }
      const ownerId = (JSON.parse(text) as { args: Record<string, string> }).args["0"]!;
      return json(res, 200, { ok: true, result: plans.live.has(ownerId) });
    });
  });

  /** What the stand-in notification service has taken, oldest first. `status` makes it refuse. */
  const told = { received: [] as Notice[], keys: [] as (string | undefined)[], status: 200 };
  const fakeNotifications = createServer((req, res) => {
    void body(req).then((text) => {
      told.keys.push(req.headers["x-evspot-service-key"] as string | undefined);
      if (told.status < 300) told.received.push(JSON.parse(text) as Notice);
      json(res, told.status, {});
    });
  });

  // Must be set before the configuration is read.
  Object.assign(process.env, settings);
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.SUBSCRIPTION_SERVICE_URL = await listen(fakePlans);
  process.env.NOTIFICATION_SERVICE_URL = await listen(fakeNotifications);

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
    .overrideProvider(StationNoticesRetryService)
    .useValue({})
    .compile();
  const nest = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(nest);
  await nest.listen(0, "127.0.0.1");
  const app = nest.getHttpServer() as Server;
  const connection = nest.get<Connection>(getConnectionToken());

  afterAll(async () => {
    await connection.dropDatabase();
    await nest.close();
    fakeUsers.close();
    fakePlans.close();
    fakeNotifications.close();
  });

  let counter = 0;
  /** An owner has a live plan unless `subscribed` is false. */
  function createAccount(input: Partial<Account> & { subscribed?: boolean } = {}): Account {
    counter += 1;
    const { subscribed, ...given } = input;
    const role = given.role ?? "user";
    const account: Account = {
      id: new mongoose.Types.ObjectId().toString(),
      name: `Test ${role} ${counter}`,
      email: `${role}${counter}@example.test`,
      role,
      blocked: false,
      createdAt: new Date().toISOString(),
      ...(role === "owner" ? { ownerStatus: "approved" as const, phone: "9876543210" } : {}),
      ...given,
    };
    accounts.set(account.id, account);
    if (role === "owner" && subscribed !== false) plans.live.add(account.id);
    return account;
  }

  function createCar(userId: string, car: Partial<Car> = {}) {
    const made = { id: new mongoose.Types.ObjectId().toString(), userId, nickname: "Test car", connectorType: "CCS2" as const, ...car };
    cars.set(made.id, made);
    return made;
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  function signIn(account: Account) {
    const key = account.role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role: account.role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key);
  }

  function signedIn(input: Parameters<typeof createAccount>[0] = {}) {
    const account = createAccount(input);
    return { account, agent: signIn(account) };
  }

  /** What one person has been told, oldest first. */
  const noticesTo = (userId: string) => told.received.filter((n) => n.userId === userId);

  return {
    app,
    /** Every address the service answers. */
    addresses: () => addressesOf(nest),
    connection,
    Station: nest.get<Model<StationSchemaClass>>(getModelToken(StationSchemaClass.name)),
    FavoriteStation: nest.get<Model<FavoriteStationSchemaClass>>(getModelToken(FavoriteStationSchemaClass.name)),
    stationNotices: nest.get(StationNoticesService),
    /** As if every window were over. */
    resetRateLimits: () => nest.get(RateLimitService)["windows"].clear(),
    users,
    plans,
    told,
    noticesTo,
    createAccount,
    createCar,
    signIn,
    signedIn,
  };
}
