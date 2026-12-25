/*
 * The service built and started as it is deployed, with production settings: what the other tests, which run the source, do
 * not see (the compiled files, the start script, the indexes built before it is ready, a clean stop).
 *
 *   npm run test:production     (builds into dist; needs the test MongoDB on 27018)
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

const DIR = fileURLToPath(new URL("../..", import.meta.url));
const NEST = join(DIR, "node_modules/@nestjs/cli/bin/nest.js");
const DB = "mongodb://127.0.0.1:27018/evspot_station_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const OWNER = "a".repeat(24);
const KEY = { "x-evspot-service-key": SERVICE_KEY, "content-type": "application/json" };

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } as NodeJS.ProcessEnv;

let others: Server;
let service: ChildProcess;
let url = "";
let log = "";
/** How many notices the notification service was sent. */
let told = 0;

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

  // The user, subscription and notification services in one.
  others = createServer((req, res) => {
    req.resume();
    const answer = (body: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/internal/notifications") told += 1;
    if (req.url?.startsWith("/internal/subscription/")) return answer({ ok: true, result: true });
    return answer({ success: true, data: { account: { id: OWNER, name: "Owner", email: "owner@example.test", role: "owner", ownerStatus: "approved", blocked: false, createdAt: new Date() } } });
  });
  const othersUrl = `http://127.0.0.1:${await listen(others)}`;

  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  // A station whose owner was not told of the review before the service stopped, and one an older version had marked as deleted.
  const station = { ownerId: new mongoose.Types.ObjectId(OWNER), address: "Marine Drive, Kochi", latitude: 9.9, longitude: 76.2, connectors: [{ type: "CCS2" }], providerType: "station_owner" };
  await mongoose.connection.db!.collection("stations").insertMany([
    {
      ...station,
      code: "EVS-000001",
      name: "Waiting",
      reviewStatus: "approved",
      reviewedAt: new Date(),
      syncVersion: 2,
      syncedVersion: 0,
      noticed: { blocked: false },
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    { ...station, code: "EVS-000002", name: "Deleted", deletedAt: new Date(), createdAt: new Date(), updatedAt: new Date() },
  ]);
  await mongoose.connection.db!.collection("counters").insertOne({ _id: "station" as never, seq: 2 });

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
      USER_SERVICE_URL: othersUrl,
      SUBSCRIPTION_SERVICE_URL: othersUrl,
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
  // Not connected when the build itself failed.
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const stations = () => mongoose.connection.db!.collection("stations");

describe("the built service", () => {
  it("built its indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    const names = async (name: string) => (await db.collection(name).indexes()).map((i) => i.name).sort();
    expect(await names("stations")).toEqual(["_id_", "code_1", "ownerId_1_createdAt_-1", "reviewStatus_1", "syncVersion_1_syncedVersion_1"]);
    expect(await names("user_favorite_stations")).toEqual(["_id_", "userId_1_stationId_1"]);
    for (const [name, unique] of [
      ["stations", "code_1"],
      ["user_favorite_stations", "userId_1_stationId_1"],
    ] as const)
      expect((await db.collection(name).indexes()).filter((i) => i.unique).map((i) => i.name)).toEqual([unique]);
  });

  it("sent the notice that was still waiting, at startup, and removed what was marked as deleted", async () => {
    await expect.poll(async () => (await stations().findOne({ code: "EVS-000001" }))?.syncedVersion).toBe(2);
    expect(told).toBe(1);
    expect(await stations().findOne({ code: "EVS-000002" })).toBeNull();
  });

  it("refuses the signed-out, services without the key, and a wrong assistant key", async () => {
    for (const path of ["/stations", "/favorites", "/map/stations", "/admin/stations"]) expect((await fetch(url + path)).status, path).toBe(401);
    expect((await fetch(`${url}/internal/station/stations.overview`, { method: "POST" })).status).toBe(401);
    expect((await fetch(`${url}/health`, { headers: { "x-evspot-agent-key": "x" } })).status).toBe(401);
  });

  it("numbers the stations an owner adds, and tells the other services which can be booked", async () => {
    const cookie = `ev_${OWNER}_access=${jwt.sign({ role: "owner" }, SECRET, { subject: OWNER, algorithm: "HS256", expiresIn: "5m" })}`;
    const headers = { cookie, "x-session-role": OWNER, "content-type": "application/json" };
    const body = JSON.stringify({ name: "Probe", address: "Marine Drive, Kochi", latitude: 9.9, longitude: 76.2, connectors: [{ type: "CCS2" }], providerType: "station_owner" });
    const added = await Promise.all(
      [1, 2].map(async () => ((await (await fetch(`${url}/stations`, { method: "POST", headers, body })).json()) as { data: { station: { code: string } } }).data.station.code),
    );
    expect(added.sort()).toEqual(["EVS-000003", "EVS-000004"]);

    const ask = async (operation: string, args: object) =>
      (await (await fetch(`${url}/internal/station/${operation}`, { method: "POST", headers: KEY, body: JSON.stringify(args) })).json()) as { ok: boolean; result: { name: string } };
    const { _id } = (await stations().findOne({ code: "EVS-000001" }))!;
    expect(await ask("stations.findApprovedById", { count: 1, args: { 0: _id.toString() } })).toMatchObject({
      ok: true,
      result: { _id: { $oid: _id.toString() }, name: "Waiting", ownerId: { $oid: OWNER } },
    });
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
