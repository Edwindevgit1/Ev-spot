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
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL("../..", import.meta.url));
const NEST = join(DIR, "node_modules/@nestjs/cli/bin/nest.js");
const DB = "mongodb://127.0.0.1:27018/evspot_auth_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";

/** Just what a shell gives a deployed service: none of the test runner's own variables. */
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } as NodeJS.ProcessEnv;

let others: Server;
let service: ChildProcess;
let url = "";
let log = "";
/** The emails the notification service was asked to send. */
const emails: { text: string }[] = [];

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

  // The user and notification services in one.
  const accounts = new Map<string, object>();
  others = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      const answer = (data: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ success: true, data }));
      if (req.url === "/internal/emails") {
        emails.push(JSON.parse(body) as { text: string });
        return answer({});
      }
      if (req.method === "POST") {
        const id = new mongoose.Types.ObjectId().toString();
        accounts.set(id, { ...(JSON.parse(body) as object), id, blocked: false, emailVerified: true, createdAt: new Date() });
        return answer({ account: accounts.get(id), created: true });
      }
      return answer({ account: accounts.get(req.url!.split("/").pop()!) });
    });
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
      USER_SERVICE_URL: othersUrl,
      NOTIFICATION_SERVICE_URL: othersUrl,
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

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("the built service", () => {
  it("built its indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    const names = async (name: string) => (await db.collection(name).indexes()).map((i) => i.name).sort();
    expect(await names("auth_credentials")).toEqual(["_id_", "email_1", "googleId_1"]);
    expect(await names("auth_sessions")).toEqual(["_id_", "expiresAt_1", "tokenHash_1", "userId_1"]);
    expect(await names("auth_pending_signups")).toEqual(["_id_", "email_1", "expiresAt_1"]);
    expect(await names("auth_password_resets")).toEqual(["_id_", "email_1", "expiresAt_1"]);
  });

  it("refuses the signed-out, and services without the key", async () => {
    for (const path of ["/auth/me", "/auth/admin/me", "/internal/credentials/x"]) expect((await fetch(url + path)).status, path).toBe(401);
  });

  it("signs somebody up, in and out, with cookies only sent over HTTPS", async () => {
    const email = "probe@example.test";
    const password = "correct horse 9";
    expect((await post("/auth/signup", { name: "Probe", email, password })).status).toBe(201);
    const code = /\b\d{6}\b/.exec(emails.at(-1)!.text)![0];
    expect((await post("/auth/verify-email", { email, code })).status).toBe(200);

    const signedIn = await post("/auth/login", { email, password });
    expect(signedIn.status).toBe(200);
    const { id } = ((await signedIn.json()) as { data: { user: { id: string } } }).data.user;
    const set = signedIn.headers.getSetCookie();
    expect(set).toHaveLength(2);
    for (const cookie of set) expect(cookie).toMatch(/; HttpOnly; Secure; SameSite=Lax$/);

    const session = { cookie: set.map((c) => c.split(";")[0]).join("; "), "x-session-role": id };
    expect((await fetch(`${url}/auth/me`, { headers: session })).status).toBe(200);
    expect((await post("/auth/refresh", {}, session)).status).toBe(200);
    // The first refresh token is used up.
    expect((await post("/auth/refresh", {}, session)).status).toBe(401);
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
