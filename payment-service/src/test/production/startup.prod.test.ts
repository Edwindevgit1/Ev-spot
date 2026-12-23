/*
 * The service built and started as it is deployed, with production settings. The other tests load each module once; a
 * production build does not (the startup code and the routes are bundled apart), and that has broken services before
 * while every other test passed.
 *
 *   npm run test:production     (builds into .next; needs the test MongoDB on 27018)
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL("../../..", import.meta.url));
const NEXT = join(DIR, "node_modules/next/dist/bin/next");
const DB = "mongodb://127.0.0.1:27018/evspot_payment_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const GATEWAY_SECRET = "production-test-gateway-secret";
const OWNER = "0123456789abcdef01234567";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv;

let others: Server;
let service: ChildProcess;
let url = "";
let log = "";
/** What the stand-in server says it still holds. */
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
  await promisify(execFile)(process.execPath, [NEXT, "build"], { cwd: DIR, env: base, maxBuffer: 16 * 1024 * 1024 });

  // The user service and the server in one.
  others = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    if (req.method === "POST") return void res.end(JSON.stringify({ ok: true, result: olderRecords }));
    res.end(
      JSON.stringify({
        success: true,
        data: { account: { id: OWNER, name: "Probe Owner", email: "probe@example.test", role: "owner", ownerStatus: "approved", blocked: false, createdAt: new Date().toISOString() } },
      }),
    );
  });
  const othersUrl = `http://127.0.0.1:${await listen(others)}`;

  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  service = spawn(process.execPath, [NEXT, "start", "--port", String(port)], {
    cwd: DIR,
    env: {
      ...base,
      APP_ENV: "production",
      MONGODB_URI: DB,
      JWT_ACCESS_SECRET: SECRET,
      SERVER_URL: othersUrl,
      USER_SERVICE_URL: othersUrl,
      WALLET_SERVICE_URL: othersUrl,
      NOTIFICATION_SERVICE_URL: othersUrl,
      INTERNAL_SERVICE_KEY: SERVICE_KEY,
      PAYMENT_GATEWAY_SECRET: GATEWAY_SECRET,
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
  // Not connected when the build itself failed.
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const signedIn = () => ({ cookie: `ev_${OWNER}_access=${jwt.sign({ role: "owner" }, SECRET, { subject: OWNER, algorithm: "HS256", expiresIn: "5m" })}`, "x-session-role": OWNER });
/** Extended JSON by hand: the test sends what another service would. */
const operation = (name: string, args: unknown[], key = SERVICE_KEY) =>
  fetch(`${url}/internal/payment/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-evspot-service-key": key },
    body: JSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }),
  });

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    const unique = async (name: string) => (await db.collection(name).indexes()).filter((i) => i.unique).map((i) => i.name);
    expect((await unique("owner_subscriptions")).sort()).toEqual(["one_active_per_owner", "one_pending_per_owner"]);
    expect(await unique("revenue_entries")).toEqual(["paymentId_1"]);
    expect(await unique("commission_transactions")).toEqual(["bookingId_1"]);
  });

  it("refuses the signed-out, and a call without the service key", async () => {
    for (const [method, path] of [
      ["GET", "/owner/subscription/current"],
      ["POST", "/owner/subscription/fixed/pay/wallet"],
      ["GET", "/admin/subscriptions/plans"],
      ["GET", `/admin/owners/${OWNER}/subscription`],
      ["POST", "/internal/payment/subscriptions.liveOwners"],
    ] as const) {
      expect((await fetch(url + path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("serves nothing while the server still holds older plans", async () => {
    const res = await fetch(`${url}/owner/subscription/current`, { headers: signedIn() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_IMPORTED" });
  });

  it("then serves an owner's plan and the other services' operations", async () => {
    olderRecords = 0;
    const res = await fetch(`${url}/owner/subscription/current`, { headers: signedIn() });
    expect(res.status).toBe(200);
    // No pretend payments in production.
    expect(await res.json()).toMatchObject({ success: true, data: { active: null, testPaymentsEnabled: false } });
    expect(await (await operation("subscriptions.ownerHasLiveSubscription", [OWNER])).json()).toEqual({ ok: true, result: false });
    expect((await operation("select", [])).status).toBe(404);
  });

  it("checks a webhook's signature over the bytes as they arrived", async () => {
    // Spaces a parsed and rewritten body would lose.
    const body = '{ "event" : "payment.captured",  "orderId": "order_nowhere", "paymentId": "pay_nowhere", "amount": 4200, "currency": "INR" }';
    const send = (signature: string) => fetch(`${url}/webhooks/payments`, { method: "POST", headers: { "content-type": "application/json", "x-signature": signature }, body });
    expect((await send("0".repeat(64))).status).toBe(401);
    expect((await send(createHmac("sha256", GATEWAY_SECRET).update(body).digest("hex"))).status).toBe(200);
    expect(await mongoose.connection.db!.collection("gateway_capture_reviews").countDocuments({ orderId: "order_nowhere" })).toBe(1);
  });

  it("logged no model registered twice and no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
  });
});
