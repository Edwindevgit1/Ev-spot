/*
 * Shared setup for the integration tests: the real routes, a throwaway PostgreSQL database, and stand-ins for the user service (who
 * an account is) and the booking service (who is on a charger, and what it does with the energy).
 *
 *   const { app, signedIn, booking, register } = await setupIntegration("evspot_charging_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { ObjectId } from "bson";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { closePool, createSchema } from "@/config/db";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./testPostgres";
import type { IChargerSession, IEnergyAnswer } from "@/interfaces/service/clients/IBookingClient";
import type { IAccount } from "@/interfaces/service/clients/IUserServiceClient";
import type { SessionKind } from "@/models/chargingRecord.model";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
export const objectId = () => new ObjectId().toString();

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, IAccount>();
  const fakeUsers = createServer((req, res) => {
    const account = accounts.get((req.url ?? "").replace("/internal/users/", ""));
    res.writeHead(account ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ success: !!account, data: { account } }));
  });

  /** The stand-in booking service. */
  const booking = {
    /** The session on each charger, by "stationId/chargerIndex". */
    sessions: new Map<string, IChargerSession>(),
    /** What it has been told, oldest first. */
    reports: [] as { kind: SessionKind; id: string; consumedKwh: number }[],
    keys: [] as (string | undefined)[],
    down: false,
    /** What it answers to a report, instead of recording it. */
    answer: undefined as IEnergyAnswer | undefined,
  };
  const fakeBooking = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const reply = (status: number, data: object = {}) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status < 300, data }));
      booking.keys.push(req.headers["x-evspot-service-key"] as string | undefined);
      if (booking.down) return reply(503);
      const url = new URL(req.url ?? "/", "http://booking.test");
      if (url.pathname === "/internal/charging/session") return reply(200, { session: booking.sessions.get(`${url.searchParams.get("stationId")}/${url.searchParams.get("chargerIndex")}`) ?? null });
      const report = JSON.parse(body) as (typeof booking.reports)[number];
      booking.reports.push(report);
      reply(200, booking.answer ?? { outcome: "recorded", consumedKwh: report.consumedKwh });
    });
  });

  // Must be set before the configuration is read.
  const database = testDatabaseUrl(dbName);
  process.env.DATABASE_URL = database;
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.BOOKING_SERVICE_URL = await listen(fakeBooking);

  const { createApp } = await import("./app");
  const { getEnv } = await import("@/config/env");
  const { getDependencies } = await import("@/config/dependencies");
  const { ChargerRepository } = await import("@/repositories/charger.repository");
  const { hashChargerKey, newChargerKey } = await import("@/services/charger/chargerKeys");
  const env = getEnv();
  const app = createApp();
  let url = "";

  beforeAll(async () => {
    await createTestDatabase(database);
    await createSchema();
    url = await listen(app);
  });
  afterAll(async () => {
    app.close();
    fakeUsers.close();
    fakeBooking.close();
    await closePool();
    await dropTestDatabase(database);
  });

  function signedIn(input: Partial<IAccount> = {}) {
    const role = input.role ?? "user";
    const account: IAccount = { id: objectId(), name: `Test ${role}`, email: `${objectId()}@example.test`, role, blocked: false, createdAt: new Date().toISOString(), ...input };
    accounts.set(account.id, account);
    const key = role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return { account, agent: request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key) };
  }

  /** A registered charger at a station of its own, and a way to send what it would. */
  async function register(stationId = objectId(), chargerIndex = 0) {
    const key = newChargerKey();
    await new ChargerRepository().save(stationId, chargerIndex, hashChargerKey(key));
    const send = (step: "start" | "meter" | "stop", body: object) => request(app).post(`/charger/${step}`).set("x-evspot-charger-key", key).send(body);
    return { key, stationId, chargerIndex, send };
  }

  /** The station has started a session on this charger. */
  function startedOn(charger: { stationId: string; chargerIndex: number }, over: Partial<IChargerSession> = {}): IChargerSession {
    const session: IChargerSession = {
      kind: "walk_in",
      id: objectId(),
      userId: objectId(),
      ownerId: objectId(),
      stationName: "Kochi Central",
      chargerLabel: "Charger 1",
      batteryKwh: 40.5,
      expectedKwh: 24.3,
      ...over,
    };
    booking.sessions.set(`${charger.stationId}/${charger.chargerIndex}`, session);
    return session;
  }

  /** Makes waiting reports due now, and sends them, as the service's timer does later. */
  async function sweepNow(): Promise<void> {
    const { pool } = await import("@/config/db");
    await pool().query("UPDATE charging_records SET report_next_attempt_at = $1 WHERE report_state = 'pending'", [new Date(0)]);
    await getDependencies().energyReporter.sweep();
  }

  return { app, env, url: () => url, booking, signedIn, register, startedOn, sweepNow };
}
