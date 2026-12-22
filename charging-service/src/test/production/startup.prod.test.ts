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
import { hashChargerKey } from "@/services/charger/chargerKeys";

const DIR = fileURLToPath(new URL("../../..", import.meta.url));
const NEXT = join(DIR, "node_modules/next/dist/bin/next");
const DB = "mongodb://127.0.0.1:27018/evspot_charging_production_test";
const SECRET = "production-test-secret-production-test-secret";
const DRIVER = "0123456789abcdef01234567";
const STATION = "0123456789abcdef01234568";
const KEY = "evc_production-test-charger-key";
/** Nothing listens here: the booking service is away. */
const AWAY = "http://127.0.0.1:1";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv;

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
      BOOKING_SERVICE_URL: AWAY,
      USER_SERVICE_URL: `http://127.0.0.1:${usersPort}`,
      INTERNAL_SERVICE_KEY: "production-test-internal-key-000000",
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
  // Not connected when the build itself failed.
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const names = (await mongoose.connection.db!.collection("chargingrecords").indexes()).map((i) => i.name);
    expect(names).toContain("chargerId_1");
  });

  it("refuses the signed-out and the unregistered, each with its own status", async () => {
    for (const [method, path] of [
      ["GET", `/charging/sessions/booking/${DRIVER}`],
      ["GET", "/owner/charging/records"],
      ["POST", "/charger/start"],
      ["POST", "/charger/meter"],
      ["POST", "/charger/stop"],
    ] as const) {
      expect((await fetch(url + path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("serves a registered charger and a signed-in driver", async () => {
    await mongoose.connection.db!.collection("chargers").insertOne({ stationId: new mongoose.Types.ObjectId(STATION), chargerIndex: 0, keyHash: hashChargerKey(KEY), createdAt: new Date() });
    const start = await fetch(`${url}/charger/start`, { method: "POST", headers: { "x-evspot-charger-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ meterWh: 0 }) });
    // The key is taken; the booking service is what is missing.
    expect(start.status).toBe(503);

    const token = jwt.sign({ role: "user" }, SECRET, { subject: DRIVER, algorithm: "HS256", expiresIn: "5m" });
    const res = await fetch(`${url}/charging/sessions/booking/${DRIVER}`, { headers: { cookie: `ev_${DRIVER}_access=${token}`, "x-session-role": DRIVER } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { record: null } });
  });

  it("logged no model registered twice and no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
  });
});
