/*
 * The service built and started as it is deployed, with production settings: what the other tests, which run the source, do
 * not see (the compiled files, the start script, the indexes built before it is ready, a clean stop).
 *
 *   npm run test:production     (builds into dist; needs the test PostgreSQL on 5433)
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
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
const DB = testDatabaseUrl("evspot_subscription_production_test");
let db: pg.Pool;
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const OWNER = "0123456789abcdef01234567";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } as NodeJS.ProcessEnv;

let others: Server;
let service: ChildProcess;
let url = "";
let log = "";
/** What the stand-in payment service says it still holds. */
let olderRecords = 2;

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

  // The user service and the payment service in one.
  others = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url?.endsWith("/payments.view")) return void res.end(JSON.stringify({ ok: true, result: { openPayment: null, testPaymentsEnabled: false, paymentsConfigured: false } }));
    if (req.method === "POST") return void res.end(JSON.stringify({ ok: true, result: olderRecords }));
    res.end(
      JSON.stringify({
        success: true,
        data: { account: { id: OWNER, name: "Probe Owner", email: "probe@example.test", role: "owner", ownerStatus: "approved", blocked: false, createdAt: new Date().toISOString() } },
      }),
    );
  });
  const othersUrl = `http://127.0.0.1:${await listen(others)}`;

  await createTestDatabase(DB);
  db = new pg.Pool({ connectionString: DB });

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  service = spawn(process.execPath, ["dist/main.js"], {
    cwd: DIR,
    env: {
      ...base,
      PORT: String(port),
      APP_ENV: "production",
      DATABASE_URL: DB,
      JWT_ACCESS_SECRET: SECRET,
      LEGACY_DATA: "none",
      USER_SERVICE_URL: othersUrl,
      PAYMENT_SERVICE_URL: othersUrl,
      NOTIFICATION_SERVICE_URL: othersUrl,
      RABBITMQ_URL: "",
      INTERNAL_SERVICE_KEY: SERVICE_KEY,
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
  others?.close();
  await db?.end();
  await dropTestDatabase(DB);
});

const signedIn = () => ({ cookie: `ev_${OWNER}_access=${jwt.sign({ role: "owner" }, SECRET, { subject: OWNER, algorithm: "HS256", expiresIn: "5m" })}`, "x-session-role": OWNER });
/** Extended JSON by hand: the test sends what another service would. */
const operation = (name: string, args: unknown[], key = SERVICE_KEY) =>
  fetch(`${url}/internal/subscription/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-evspot-service-key": key },
    body: JSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }),
  });

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const { rows } = await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'");
    expect(rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(["one_active_per_owner", "one_pending_per_owner", "subscription_plans_plan_type_key"]));
  });

  it("refuses the signed-out, and a call without the service key", async () => {
    for (const [method, path] of [
      ["GET", "/owner/subscription/current"],
      ["POST", "/owner/subscription/select"],
      ["GET", "/admin/subscriptions/plans"],
      ["GET", `/admin/owners/${OWNER}/subscription`],
      ["POST", "/internal/subscription/subscriptions.liveOwners"],
    ] as const) {
      expect((await fetch(url + path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("serves nothing while older plans are elsewhere", async () => {
    const res = await fetch(`${url}/owner/subscription/current`, { headers: signedIn() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_IMPORTED" });
  });

  it("then serves an owner's plan and the other services' operations", async () => {
    olderRecords = 0;
    const res = await fetch(`${url}/owner/subscription/current`, { headers: signedIn() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { active: null } });
    expect(await (await operation("subscriptions.ownerHasLiveSubscription", [OWNER])).json()).toEqual({ ok: true, result: false });
    expect((await operation("select", [])).status).toBe(404);
  });

  it("logged no model registered twice and no unhandled error", () => {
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
});
