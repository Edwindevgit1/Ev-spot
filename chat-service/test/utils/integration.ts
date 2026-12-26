/*
 * Shared setup for the integration tests: the real app, a throwaway MongoDB, and one stand-in for the three services this
 * one asks: the user service (is the account blocked?), the booking service (whose session is it?) and the notification
 * service (which keeps what it was sent).
 *
 *   const { app, signedIn, session, bookings, notices } = await setupIntegration("evspot_chat_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { getConnectionToken } from "@nestjs/mongoose";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import mongoose, { type Connection } from "mongoose";
import request from "supertest";
import { afterAll } from "vitest";
import type { ChatSession } from "../../src/clients/booking/booking.client";
import type { Notice } from "../../src/clients/notification/notification.client";
import type { AppConfig } from "../../src/config/app-config.type";

export const SERVICE_KEY = "test-internal-service-key-test-internal";

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, { blocked: boolean }>();
  /** Bookings and walk-ins the stand-in booking service knows, by id. */
  const bookings = { sessions: new Map<string, ChatSession>(), down: false };
  const notices: Notice[] = [];
  /** `down`: the stand-in notification service refuses what it is sent. */
  const notifications = { down: false };
  const fake = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake.test");
    const answer = (status: number, data?: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status < 400, data }));
    if (req.headers["x-evspot-service-key"] !== SERVICE_KEY) return answer(401);
    if (url.pathname === "/internal/chat/session") {
      if (bookings.down) return answer(503);
      const found = bookings.sessions.get(url.searchParams.get("id") ?? "");
      return answer(200, { session: found && found.kind === url.searchParams.get("kind") ? found : null });
    }
    if (url.pathname === "/internal/notifications") {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      return void req.on("end", () => {
        if (notifications.down) return answer(503);
        notices.push(JSON.parse(body) as Notice);
        answer(201);
      });
    }
    const id = /^\/internal\/users\/(\w+)$/.exec(url.pathname)?.[1];
    const account = id ? accounts.get(id) : undefined;
    return account ? answer(200, { account: { id, ...account } }) : answer(404);
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const others = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = others;
  process.env.BOOKING_SERVICE_URL = others;
  process.env.NOTIFICATION_SERVICE_URL = others;
  process.env.INTERNAL_SERVICE_KEY = SERVICE_KEY;
  // No timer: a test that wants another try asks for it.
  process.env.NOTIFICATION_RELAY_INTERVAL_MS ??= "0";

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

  /** An account the user service knows, its session cookie, and a Supertest agent signed in as it. */
  function signedIn(input: { blocked?: boolean; role?: "user" | "owner" | "admin" } = {}) {
    const id = new mongoose.Types.ObjectId().toString();
    accounts.set(id, { blocked: !!input.blocked });
    const token = jwt.sign({ role: input.role ?? "user" }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: id, expiresIn: "15m" });
    const cookie = `ev_${id}_access=${token}`;
    return { id, cookie, agent: request.agent(app).set("cookie", cookie).set("x-session-role", id) };
  }

  /** A driver, a station owner, and an open booking between them. */
  function session(over: Partial<ChatSession> = {}) {
    const driver = signedIn();
    const owner = signedIn({ role: "owner" });
    const found: ChatSession = {
      kind: "booking",
      id: new mongoose.Types.ObjectId().toString(),
      driverId: driver.id,
      ownerId: owner.id,
      driverName: "Asha Nair",
      stationName: "Kochi Central",
      open: true,
      ...over,
    };
    bookings.sessions.set(found.id, found);
    return { driver, owner, found };
  }

  return { app, nest, signedIn, session, bookings, notices, notifications };
}
