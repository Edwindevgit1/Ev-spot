/*
 * Shared setup for the integration tests: the real app over a throwaway PostgreSQL database, and stand-ins for the user service (who
 * an account is) and the booking service (who is on a charger, and what it does with the energy).
 *
 *   const { app, signedIn, booking, register } = await setupIntegration("evspot_charging_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { ObjectId } from "bson";
import request from "supertest";
import { afterAll } from "vitest";
import { hashChargerKey, newChargerKey } from "../../src/chargers/domain/charger-key";
import { ChargerRepository } from "../../src/chargers/infrastructure/persistence/charger.repository";
import { EnergyReporterService } from "../../src/charging/energy-reporter.service";
import type { ChargerSession, EnergyAnswer } from "../../src/clients/booking/booking.client";
import type { Account } from "../../src/clients/user/user.client";
import type { SessionKind } from "../../src/charging/domain/charging-record";
import { database, startTestApp } from "./test-app";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./test-postgres";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
export const SERVICE_KEY = "test-internal-service-key-test-internal";
export const objectId = () => new ObjectId().toString();

export async function setupIntegration(dbName: string) {
  const accounts = new Map<string, Account>();
  const fakeUsers = createServer((req, res) => {
    const account = accounts.get((req.url ?? "").replace("/internal/users/", ""));
    res.writeHead(account ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ success: !!account, data: { account } }));
  });

  /** The stand-in booking service. */
  const booking = {
    /** The session on each charger, by "stationId/chargerIndex". */
    sessions: new Map<string, ChargerSession>(),
    /** What it has been told, oldest first. */
    reports: [] as { kind: SessionKind; id: string; consumedKwh: number }[],
    keys: [] as (string | undefined)[],
    down: false,
    /** What it answers to a report, instead of recording it. */
    answer: undefined as EnergyAnswer | undefined,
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

  // Before the app starts, which reads them.
  const databaseUrl = testDatabaseUrl(dbName);
  process.env.DATABASE_URL = databaseUrl;
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.BOOKING_SERVICE_URL = await listen(fakeBooking);
  process.env.INTERNAL_SERVICE_KEY = SERVICE_KEY;

  await createTestDatabase(databaseUrl);
  const nest = await startTestApp();
  const app = nest.getHttpServer() as Server;
  const { port } = app.address() as AddressInfo;

  afterAll(async () => {
    await nest.close();
    fakeUsers.close();
    fakeBooking.close();
    await dropTestDatabase(databaseUrl);
  });

  function signedIn(input: Partial<Account> = {}) {
    const role = input.role ?? "user";
    const account: Account = { id: objectId(), name: `Test ${role}`, email: `${objectId()}@example.test`, role, blocked: false, createdAt: new Date().toISOString(), ...input };
    accounts.set(account.id, account);
    const key = role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return { account, agent: request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key) };
  }

  /** A registered charger at a station of its own, and a way to send what it would. */
  async function register(stationId = objectId(), chargerIndex = 0) {
    const key = newChargerKey();
    await nest.get(ChargerRepository).save(stationId, chargerIndex, hashChargerKey(key));
    const send = (step: "start" | "meter" | "stop", body: object) => request(app).post(`/charger/${step}`).set("x-evspot-charger-key", key).send(body);
    return { key, stationId, chargerIndex, send };
  }

  /** The station has started a session on this charger. */
  function startedOn(charger: { stationId: string; chargerIndex: number }, over: Partial<ChargerSession> = {}): ChargerSession {
    const session: ChargerSession = {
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
    await database().query("UPDATE charging_records SET report_next_attempt_at = $1 WHERE report_state = 'pending'", [new Date(0)]);
    await nest.get(EnergyReporterService).sweep();
  }

  return { app, url: `http://127.0.0.1:${port}`, booking, signedIn, register, startedOn, sweepNow };
}
