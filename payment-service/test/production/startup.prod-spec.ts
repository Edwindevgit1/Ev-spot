/*
 * The service built and started as it is deployed, with production settings: what the other tests, which run the source, do
 * not see (the compiled files, the start script, the indexes built before it is ready, a clean stop).
 *
 *   npm run test:production     (builds into dist; needs the test MongoDB on 27018)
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

const DIR = fileURLToPath(new URL("../..", import.meta.url));
const NEST = join(DIR, "node_modules/@nestjs/cli/bin/nest.js");
const DB = "mongodb://127.0.0.1:27018/evspot_payment_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const GATEWAY_SECRET = "production-test-gateway-secret";
const RAZORPAY_WEBHOOK_SECRET = "production-test-webhook-secret";
const OWNER = "0123456789abcdef01234567";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } as NodeJS.ProcessEnv;

let others: Server;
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

  // Every other service in one.
  others = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    if (req.method === "POST") return void res.end(JSON.stringify({ ok: true, result: null }));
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
  service = spawn(process.execPath, ["dist/main.js"], {
    cwd: DIR,
    env: {
      ...base,
      PORT: String(port),
      APP_ENV: "production",
      MONGODB_URI: DB,
      JWT_ACCESS_SECRET: SECRET,
      STATION_SERVICE_URL: othersUrl,
      BOOKING_SERVICE_URL: othersUrl,
      USER_SERVICE_URL: othersUrl,
      WALLET_SERVICE_URL: othersUrl,
      SUBSCRIPTION_SERVICE_URL: othersUrl,
      NOTIFICATION_SERVICE_URL: othersUrl,
      RABBITMQ_URL: "",
      INTERNAL_SERVICE_KEY: SERVICE_KEY,
      PAYMENT_GATEWAY_SECRET: GATEWAY_SECRET,
      // Not a real key, and nothing here makes the service call Razorpay.
      RAZORPAY_KEY_ID: "rzp_live_productiontest",
      RAZORPAY_KEY_SECRET: "production-test-key-secret",
      RAZORPAY_WEBHOOK_SECRET,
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
    expect(await unique("revenue_entries")).toEqual(["paymentId_1"]);
    expect(await unique("commission_transactions")).toEqual(["bookingId_1"]);
    expect((await unique("wallet_top_ups")).sort()).toEqual(["orderId_1", "providerPaymentId_1"]);
  });

  it("refuses the signed-out, and a call without the service key", async () => {
    for (const [method, path] of [
      ["GET", "/owner/subscription/commissions"],
      ["POST", "/owner/subscription/fixed/pay/wallet"],
      ["GET", "/admin/subscriptions/revenue"],
      ["GET", "/admin/subscriptions/payments"],
      ["POST", "/internal/payment/figures.totals"],
      ["GET", "/admin/dashboard"],
      ["GET", "/payments/topups"],
      ["POST", "/payments/topups"],
    ] as const) {
      expect((await fetch(url + path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("serves nothing until the older payments are known to be here", async () => {
    const res = await fetch(`${url}/owner/subscription/commissions`, { headers: signedIn() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_IMPORTED" });
  });

  it("then serves an owner's money pages and the other services' operations", async () => {
    await mongoose.connection.db!.collection<{ _id: string }>("payment_meta").insertOne({ _id: "payments-ready" });
    const res = await fetch(`${url}/owner/subscription/commissions`, { headers: signedIn() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { commissions: [] } });
    // No pretend payments in production.
    expect(await (await operation("payments.view", [OWNER])).json()).toMatchObject({ ok: true, result: { openPayment: null, testPaymentsEnabled: false } });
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

  it("adds money to a wallet on Razorpay's signed report, and only then", async () => {
    expect(await (await fetch(`${url}/payments/topups`, { headers: signedIn() })).json()).toMatchObject({ data: { enabled: true, testMode: false } });
    const topUps = mongoose.connection.db!.collection("wallet_top_ups");
    await topUps.insertOne({ userId: new mongoose.Types.ObjectId(OWNER), amountPaise: 4200, currency: "INR", status: "created", orderId: "order_prod", mode: "live", checks: 0 });
    const entity = { id: "pay_prod", order_id: "order_prod", amount: 4200, currency: "INR", status: "captured" };
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity } } }, null, 1);
    const send = (signature: string) => fetch(`${url}/webhooks/topups`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": signature }, body });
    expect((await send("0".repeat(64))).status).toBe(401);
    expect(await topUps.findOne({ orderId: "order_prod" })).toMatchObject({ status: "created" });
    expect((await send(createHmac("sha256", RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex"))).status).toBe(200);
    expect(await topUps.findOne({ orderId: "order_prod" })).toMatchObject({ status: "credited", providerPaymentId: "pay_prod" });
  });

  it("logged no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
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
