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
const DB = "mongodb://127.0.0.1:27018/evspot_user_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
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

  // The auth and notification services in one.
  others = createServer((req, res) => {
    req.resume();
    if (req.url === "/internal/notifications") told += 1;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ success: true, data: { hasPassword: true, emailVerified: true } }));
  });
  const othersUrl = `http://127.0.0.1:${await listen(others)}`;

  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  // An account whose welcome was not delivered before the service stopped.
  await mongoose.connection
    .db!.collection("users")
    .insertOne({ name: "Waiting", email: "waiting@example.test", role: "user", emailVerified: true, syncVersion: 1, syncedVersion: 0, createdAt: new Date(), updatedAt: new Date() });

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
      AUTH_SERVICE_URL: othersUrl,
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

const account = async (email: string) => {
  const res = await fetch(`${url}/internal/users`, { method: "POST", headers: KEY, body: JSON.stringify({ name: "Probe", email, role: "user" }) });
  return { status: res.status, ...((await res.json()) as { data: { account: { id: string }; created: boolean } }).data };
};

describe("the built service", () => {
  it("built its indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    const names = async (name: string) => (await db.collection(name).indexes()).map((i) => i.name).sort();
    expect(await names("users")).toEqual(["_id_", "email_1", "syncVersion_1_syncedVersion_1"]);
    expect(await names("user_cars")).toEqual(["_id_", "userId_1"]);
    expect((await db.collection("users").indexes()).filter((i) => i.unique).map((i) => i.name)).toEqual(["email_1"]);
  });

  it("sent the notice that was still waiting, at startup", async () => {
    await expect.poll(async () => (await mongoose.connection.db!.collection("users").findOne({ email: "waiting@example.test" }))?.syncedVersion).toBe(1);
    expect(told).toBe(1);
  });

  it("refuses the signed-out, and services without the key", async () => {
    for (const path of ["/user/profile", "/cars", "/admin/users", "/internal/users?ids=x"]) expect((await fetch(url + path)).status, path).toBe(401);
  });

  it("creates one account per email, and answers its person", async () => {
    const [a, b] = await Promise.all([account("probe@example.test"), account("probe@example.test")]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.account.id).toBe(b.account.id);
    const { id } = a.account;
    const cookie = `ev_${id}_access=${jwt.sign({ role: "user" }, SECRET, { subject: id, algorithm: "HS256", expiresIn: "5m" })}`;
    const res = await fetch(`${url}/user/profile`, { headers: { cookie, "x-session-role": id } });
    expect(((await res.json()) as { data: { user: object } }).data.user).toMatchObject({ id, email: "probe@example.test", hasPassword: true });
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
