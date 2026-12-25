/*
 * The service built and started as it is deployed, with production settings: what the other tests, which run the source, do
 * not see (the compiled files, the start script, the indexes built before it is ready, a clean stop).
 *
 *   npm run test:production     (builds into dist; needs the test PostgreSQL on 5433)
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "../utils/test-postgres";

const DIR = fileURLToPath(new URL("../..", import.meta.url));
const NEST = join(DIR, "node_modules/@nestjs/cli/bin/nest.js");
const DB = testDatabaseUrl("evspot_booking_production_test");
let db: pg.Pool;
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const DRIVER = "0123456789abcdef01234567";
/** Nothing listens here: the services this one calls are away. */
const AWAY = "http://127.0.0.1:1";
/** Only these answer someone who is not signed in. */
const PUBLIC = ["/health", "/ready"];

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } as NodeJS.ProcessEnv;

/** Every route, as its controller declares it. */
const src = join(DIR, "src");
const routes = (readdirSync(src, { recursive: true }) as string[])
  .filter((file) => file.endsWith(".controller.ts"))
  .flatMap((file) => {
    const text = readFileSync(join(src, file), "utf8");
    const prefix = /@Controller\("([^"]*)"\)/.exec(text)?.[1] ?? "";
    return [...text.matchAll(/^ {2}@(Get|Post|Patch|Put|Delete)\((?:"([^"]*)")?\)/gm)].map((m) => ({ method: m[1]!.toUpperCase(), path: `/${[prefix, m[2]].filter(Boolean).join("/")}` }));
  });
const address = (path: string) => path.replace(":clientRequestId", "production-test-key").replace(":id", DRIVER).replace(":operation", "records.count");

let users: Server;
let settings: NodeJS.ProcessEnv;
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
  await promisify(execFile)(process.execPath, [NEST, "build"], { cwd: DIR, env: base, maxBuffer: 16 * 1024 * 1024 });

  users = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { account: { id: DRIVER, name: "Probe Driver", email: "probe@example.test", role: "user", blocked: false, createdAt: new Date().toISOString() } } }));
  });
  const usersPort = await listen(users);

  await createTestDatabase(DB);
  db = new pg.Pool({ connectionString: DB });

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  settings = {
    ...base,
    PORT: String(port),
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
    INTERNAL_SERVICE_KEY: SERVICE_KEY,
    AGENT_SERVICE_KEY: "production-test-agent-key-000000000",
    LOG_LEVEL: "warn",
  };
  service = spawn(process.execPath, ["dist/main.js"], { cwd: DIR, env: settings });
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

const signedIn = () => ({
  cookie: `ev_${DRIVER}_access=${jwt.sign({ role: "user" }, SECRET, { subject: DRIVER, algorithm: "HS256", expiresIn: "5m" })}`,
  "x-session-role": DRIVER,
  "content-type": "application/json",
});

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const { rows } = await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'");
    expect(rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(["bookings_slot_key", "bookings_driver_hour_key", "bookings_request_key", "walk_ins_request_key"]));
  });

  it("has every route, and asks a signed-out caller to log in", async () => {
    expect(routes.length).toBeGreaterThan(30);
    for (const { method, path } of routes) {
      const res = await fetch(url + address(path), { method });
      const what = `${method} ${path}`;
      if (PUBLIC.includes(path)) expect(res.status, what).toBeLessThan(500);
      else expect(res.status, what).toBe(401);
    }
  });

  it("answers a signed-in driver: a read from the database, and a refusal with its own status", async () => {
    const headers = signedIn();
    const list = await fetch(`${url}/bookings`, { headers });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ success: true, data: { bookings: [] } });
    const missing = await fetch(`${url}/bookings/${DRIVER}/cancel`, { method: "PATCH", headers, body: "{}" });
    expect(missing.status).toBe(404);
  });

  it("asks the caller to try again when a service it needs is away", async () => {
    const res = await fetch(`${url}/map/stations/availability?ids=${DRIVER}`, { headers: signedIn() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ success: false, code: "UPSTREAM_UNAVAILABLE" });
  });

  it("answers the payment service's reads", async () => {
    const count = await fetch(`${url}/internal/booking/records.count`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-evspot-service-key": SERVICE_KEY },
      body: JSON.stringify({ count: 0, args: {} }),
    });
    expect(count.status).toBe(200);
    expect(await count.json()).toEqual({ ok: true, result: 0 });
  });

  it("logged no unhandled error", () => {
    expect(log).not.toMatch(/Unhandled error/);
  });

  it("does not show its API docs", async () => {
    for (const path of ["/docs", "/docs-json"]) expect((await fetch(url + path)).status, path).toBe(404);
  });

  it("stops when asked", async () => {
    const gone = new Promise<number | null>((done) => service.once("exit", (code) => done(code)));
    service.kill("SIGTERM");
    expect(await gone).toBe(0);
  });

  it("does not start, and says why, when an index it relies on cannot be made", async () => {
    await db.query("DROP INDEX walk_ins_request_key");
    await db.query("CREATE INDEX walk_ins_request_key ON walk_in_sessions (id)");
    const failed = await promisify(execFile)(process.execPath, ["dist/main.js"], { cwd: DIR, env: settings }).then(
      () => ({ code: 0, stderr: "" }),
      (e: unknown) => e as { code: number; stderr: string },
    );
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("walk_ins_request_key");
  });
});
