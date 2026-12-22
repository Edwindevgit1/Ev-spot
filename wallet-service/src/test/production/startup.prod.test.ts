/*
 * The service built and started as it is deployed, with production settings. The other tests load each module once; a
 * production build does not (the startup code and the routes are bundled apart), and that has broken services before
 * while every other test passed.
 *
 *   npm run test:production     (builds into .next; needs the test MongoDB on 27018)
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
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
const DB = "mongodb://127.0.0.1:27018/evspot_wallet_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const DRIVER = "0123456789abcdef01234567";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv;

let others: Server;
let service: ChildProcess;
let url = "";
let log = "";
/** What the stand-in server says it still holds. */
let olderWallets = 2;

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
    if (req.method === "POST") return void res.end(JSON.stringify({ ok: true, result: olderWallets }));
    res.end(JSON.stringify({ success: true, data: { account: { id: DRIVER, name: "Probe Driver", email: "probe@example.test", role: "user", blocked: false, createdAt: new Date().toISOString() } } }));
  });
  const othersUrl = `http://127.0.0.1:${await listen(others)}`;

  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  service = spawn(process.execPath, [NEXT, "start", "--port", String(port)], {
    cwd: DIR,
    env: { ...base, APP_ENV: "production", MONGODB_URI: DB, JWT_ACCESS_SECRET: SECRET, SERVER_URL: othersUrl, USER_SERVICE_URL: othersUrl, INTERNAL_SERVICE_KEY: SERVICE_KEY, LOG_LEVEL: "warn" },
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

const signedIn = () => ({ cookie: `ev_${DRIVER}_access=${jwt.sign({ role: "user" }, SECRET, { subject: DRIVER, algorithm: "HS256", expiresIn: "5m" })}`, "x-session-role": DRIVER });
/** Extended JSON by hand: the test sends what another service would. */
const operation = (name: string, args: unknown[], key = SERVICE_KEY) =>
  fetch(`${url}/internal/wallet/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-evspot-service-key": key },
    body: JSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }),
  });

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    expect((await db.collection("wallets").indexes()).filter((i) => i.unique).map((i) => i.name)).toContain("userId_1");
    expect((await db.collection("wallet_transactions").indexes()).filter((i) => i.unique).map((i) => i.name)).toContain("userId_1_type_1_requestKey_1");
  });

  it("refuses the signed-out, and a call without the service key", async () => {
    for (const [method, path] of [
      ["GET", "/wallet"],
      ["POST", "/wallet/topup"],
      ["GET", "/owner/wallet"],
      ["POST", "/owner/wallet/topup"],
      ["POST", "/internal/wallet/balanceOf"],
    ] as const) {
      expect((await fetch(url + path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("serves nothing while the server still holds older wallets", async () => {
    const res = await fetch(`${url}/wallet`, { headers: signedIn() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_IMPORTED" });
  });

  it("then serves a wallet and the other services' operations, with refusals as answers", async () => {
    olderWallets = 0;
    const res = await fetch(`${url}/wallet`, { headers: signedIn() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { balancePaise: 0, topUpEnabled: false } });

    // No pretend money in production.
    const topUp = await fetch(`${url}/wallet/topup`, { method: "POST", headers: { ...signedIn(), "content-type": "application/json" }, body: JSON.stringify({ amountRupees: 100 }) });
    expect(topUp.status).toBe(503);

    const paid = await operation("payForRequest", [DRIVER, 3000, { $oid: DRIVER }, "production-key-0000001", 1]);
    expect(paid.status).toBe(200);
    expect(await paid.json()).toMatchObject({ ok: false, error: { code: "INSUFFICIENT_BALANCE" } });
    expect((await operation("pay", [])).status).toBe(404);
  });

  it("logged no model registered twice and no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
  });
});
