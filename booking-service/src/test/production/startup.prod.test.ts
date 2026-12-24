/*
 * The service built and started as it is deployed, with production settings. The other tests load each module once; a
 * production build does not (the startup code and the routes are bundled apart). That stopped this service from answering
 * at all, and then turned every refusal into a 500, while all of those tests passed.
 *
 *   npm run test:production     (builds into .next; needs the test PostgreSQL on 5433)
 */
import pg from "pg";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "../testPostgres";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL("../../..", import.meta.url));
const NEXT = join(DIR, "node_modules/next/dist/bin/next");
const DB = testDatabaseUrl("evspot_booking_production_test");
let db: pg.Pool;
const SECRET = "production-test-secret-production-test-secret";
const DRIVER = "0123456789abcdef01234567";
/** Nothing listens here: the services this one calls are away. */
const AWAY = "http://127.0.0.1:1";
/** Only these answer someone who is not signed in. */
const PUBLIC = ["/health", "/ready", "/map/stations/availability", "/[...path]"];

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv;

const appDir = join(DIR, "src/app");
const routes = (readdirSync(appDir, { recursive: true }) as string[])
  .filter((file) => file.endsWith("route.ts"))
  .flatMap((file) => {
    const path = `/${file.replace(/\/?route\.ts$/, "")}`;
    const methods = [...readFileSync(join(appDir, file), "utf8").matchAll(/\b(GET|POST|PATCH|PUT|DELETE)\b(?=[^\n]*=)/g)].map((m) => m[1]!);
    return [...new Set(methods)].map((method) => ({ method, path }));
  });
const address = (path: string) => path.replace("[...path]", "nothing-here").replace("[clientRequestId]", "production-test-key").replace("[id]", DRIVER);

let users: Server;
let service: ChildProcess;
let url = "";
let log = "";

const listen = (server: Server) => new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)));
const freePort = async () => {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((done) => probe.close(done));
  return port;
};

beforeAll(async () => {
  // No settings at all: a build needs none.
  await promisify(execFile)(process.execPath, [NEXT, "build"], { cwd: DIR, env: base, maxBuffer: 16 * 1024 * 1024 });

  users = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { account: { id: DRIVER, name: "Probe Driver", email: "probe@example.test", role: "user", blocked: false, createdAt: new Date().toISOString() } } }));
  });
  const usersPort = await listen(users);

  await createTestDatabase(DB);
  db = new pg.Pool({ connectionString: DB });

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  service = spawn(process.execPath, [NEXT, "start", "--port", String(port)], {
    cwd: DIR,
    env: {
      ...base,
      APP_ENV: "production",
      DATABASE_URL: DB,
      JWT_ACCESS_SECRET: SECRET,
      STATION_SERVICE_URL: AWAY,
      WALLET_SERVICE_URL: AWAY,
      PAYMENT_SERVICE_URL: AWAY,
      SUBSCRIPTION_SERVICE_URL: AWAY,
      NOTIFICATION_SERVICE_URL: AWAY,
      RABBITMQ_URL: "",
      USER_SERVICE_URL: `http://127.0.0.1:${usersPort}`,
      INTERNAL_SERVICE_KEY: "production-test-internal-key-000000",
      AGENT_SERVICE_KEY: "production-test-agent-key-000000000",
      LOG_LEVEL: "warn",
    },
  });
  service.stdout!.on("data", (d: Buffer) => (log += d.toString()));
  service.stderr!.on("data", (d: Buffer) => (log += d.toString()));

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && service.exitCode === null) {
    if (
      await fetch(`${url}/ready`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`The built service did not become ready.\n${log.slice(-3000)}`);
}, 300_000);

afterAll(async () => {
  if (service && service.exitCode === null) {
    const gone = new Promise((done) => service.once("exit", done));
    service.kill("SIGTERM");
    await gone;
  }
  users?.close();
  await db?.end();
  await dropTestDatabase(DB);
});

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const { rows } = await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'");
    expect(rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(["bookings_slot_key", "bookings_driver_hour_key", "bookings_request_key", "walk_ins_request_key"]));
  });

  it("loads every route, and asks a signed-out caller to log in", async () => {
    expect(routes.length).toBeGreaterThan(30);
    for (const { method, path } of routes) {
      const res = await fetch(url + address(path), { method });
      const what = `${method} ${path}`;
      if (PUBLIC.includes(path)) expect(res.status, what).toBeLessThan(500);
      else expect(res.status, what).toBe(401);
    }
  });

  it("answers a signed-in driver: a read from the database, and a refusal with its own status", async () => {
    const token = jwt.sign({ role: "user" }, SECRET, { subject: DRIVER, algorithm: "HS256", expiresIn: "5m" });
    const headers = { cookie: `ev_${DRIVER}_access=${token}`, "x-session-role": DRIVER, "content-type": "application/json" };
    const list = await fetch(`${url}/bookings`, { headers });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ success: true, data: { bookings: [] } });
    const missing = await fetch(`${url}/bookings/${DRIVER}/cancel`, { method: "PATCH", headers, body: "{}" });
    expect(missing.status).toBe(404);
  });

  it("logged no model registered twice and no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
  });
});
