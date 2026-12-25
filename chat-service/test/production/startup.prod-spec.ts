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
const DB = "mongodb://127.0.0.1:27018/evspot_chat_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const OWNER = "0123456789abcdef01234567";
const DRIVER = "0123456789abcdef01234568";
const BOOKING = "0123456789abcdef01234569";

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

  // The user, booking and notification services in one.
  others = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    const session = { kind: "booking", id: BOOKING, driverId: DRIVER, ownerId: OWNER, driverName: "Probe Driver", stationName: "Probe Station", open: true };
    res.end(JSON.stringify({ success: true, data: { session, account: { id: OWNER, blocked: false } } }));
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
      BOOKING_SERVICE_URL: othersUrl,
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

const signedIn = () => ({
  cookie: `ev_${OWNER}_access=${jwt.sign({ role: "owner" }, SECRET, { subject: OWNER, algorithm: "HS256", expiresIn: "5m" })}`,
  "x-session-role": OWNER,
  "content-type": "application/json",
});
const post = (path: string, body: unknown) => fetch(url + path, { method: "POST", headers: signedIn(), body: JSON.stringify(body) });

describe("the built service", () => {
  it("built its unique indexes before it was ready", async () => {
    const db = mongoose.connection.db!;
    const unique = async (name: string) => (await db.collection(name).indexes()).filter((i) => i.unique).map((i) => i.name);
    expect(await unique("conversations")).toEqual(["kind_1_sessionId_1"]);
    expect(await unique("messages")).toEqual(["conversationId_1_senderId_1_clientMessageId_1"]);
  });

  it("refuses the signed-out", async () => {
    for (const path of ["/chat/conversations", "/chat/unread", "/chat/stream"]) expect((await fetch(url + path)).status, path).toBe(401);
  });

  it("sends a message to a stream that another route opened, since every controller shares one hub", async () => {
    const aborted = new AbortController();
    const stream = await fetch(`${url}/chat/stream?session=${OWNER}`, { headers: signedIn(), signal: aborted.signal });
    const reader = stream.body!.getReader();
    let text = "";
    const until = async (wanted: string) => {
      while (!text.includes(wanted)) text += new TextDecoder().decode((await reader.read()).value);
    };
    await until("event: ready");
    const opened = (await (await post("/chat/conversations", { kind: "booking", sessionId: BOOKING })).json()) as { data: { conversation: { id: string } } };
    expect((await post(`/chat/conversations/${opened.data.conversation.id}/messages`, { text: "Hello there", clientMessageId: "production-1" })).status).toBe(201);
    await until("Hello there");
    aborted.abort();
  });

  it("logged no model registered twice and no unhandled error", () => {
    expect(log).not.toMatch(/OverwriteModelError|Unhandled error/);
  });

  it("does not show its API docs", async () => {
    for (const path of ["/docs", "/docs-json"]) expect((await fetch(url + path)).status, path).toBe(404);
  });

  it("stops when asked, ending the streams that are open", async () => {
    const stream = await fetch(`${url}/chat/stream?session=${OWNER}`, { headers: signedIn() });
    const gone = new Promise<number | null>((done) => service.once("exit", (code) => done(code)));
    service.kill("SIGTERM");
    expect(await stream.text()).toContain("event: ready");
    expect(await gone).toBe(0);
  });
});
