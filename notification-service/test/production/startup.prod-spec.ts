/*
 * The service built and started as it is deployed, with production settings: what the other tests, which run the source, do
 * not see (the compiled files, the start script, the indexes built before it is ready, a clean stop).
 *
 *   npm run test:production     (builds into dist; needs the test MongoDB on 27018, and RABBITMQ_TEST_URL for one test)
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { Connection } from "rabbitmq-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL("../..", import.meta.url));
const NEST = join(DIR, "node_modules/@nestjs/cli/bin/nest.js");
const DB = "mongodb://127.0.0.1:27018/evspot_notification_production_test";
const SECRET = "production-test-secret-production-test-secret";
const SERVICE_KEY = "production-test-internal-key-000000";
const DRIVER = "0123456789abcdef01234567";
const RABBITMQ = process.env.RABBITMQ_TEST_URL ?? "";
if (process.env.CI && !RABBITMQ && process.env.GITHUB_JOB === "integration") throw new Error("RABBITMQ_TEST_URL is not set");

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

  // The user service.
  others = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { account: { id: DRIVER, blocked: false } } }));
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
      // Without one for the tests, an address where nothing answers: the service has to work all the same.
      RABBITMQ_URL: RABBITMQ || "amqp://127.0.0.1:1",
      SMTP_HOST: "smtp.invalid",
      INTERNAL_SERVICE_KEY: SERVICE_KEY,
      LOG_LEVEL: "info",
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
  cookie: `ev_${DRIVER}_access=${jwt.sign({ role: "user" }, SECRET, { subject: DRIVER, algorithm: "HS256", expiresIn: "5m" })}`,
  "x-session-role": DRIVER,
});
const internal = (body: unknown, key = SERVICE_KEY) =>
  fetch(`${url}/internal/notifications`, { method: "POST", headers: { "content-type": "application/json", "x-evspot-service-key": key }, body: JSON.stringify(body) });
const notice = (key: string, title: string) => ({ key, userId: DRIVER, title, body: "See you at 3:00 pm." });

/** The driver's open page. */
async function openStream() {
  const aborted = new AbortController();
  const stream = await fetch(`${url}/user/notifications/stream?session=${DRIVER}`, { headers: signedIn(), signal: aborted.signal });
  const reader = stream.body!.getReader();
  let text = "";
  const until = async (wanted: string) => {
    while (!text.includes(wanted)) text += new TextDecoder().decode((await reader.read()).value);
  };
  await until("event: ready");
  return { until, close: () => aborted.abort() };
}

describe("the built service", () => {
  it("built the unique index that stores a notice once, before it was ready", async () => {
    const indexes = await mongoose.connection.db!.collection("notifications").indexes();
    expect(indexes.filter((i) => i.unique).map((i) => i.name)).toEqual(["key_1"]);
  });

  it("answers what it refuses with the reason, not with a 500", async () => {
    expect((await fetch(`${url}/user/notifications`)).status).toBe(401);
    expect((await internal(notice("k", "t"), "wrong".repeat(10))).status).toBe(401);
    expect((await internal({ key: "k" })).status).toBe(400);
    expect((await fetch(`${url}/user/notifications/0123456789abcdef01234569/read`, { method: "PATCH", headers: signedIn() })).status).toBe(404);
  });

  it("tells the open page about a notice that arrives over HTTP", async () => {
    const page = await openStream();
    expect((await internal(notice("production-http", "Over HTTP"))).status).toBe(201);
    await page.until("Over HTTP");
    page.close();
  });

  it.skipIf(!RABBITMQ)("tells the open page about a notice that arrives through RabbitMQ", async () => {
    const page = await openStream();
    const connection = new Connection(RABBITMQ);
    connection.on("error", () => undefined);
    const publisher = connection.createPublisher({ confirm: true });
    await publisher.send({ exchange: "evspot.events", routingKey: "notice.booking", mandatory: true, durable: true }, notice("production-rabbitmq", "Through RabbitMQ"));
    await page.until("Through RabbitMQ");
    page.close();
    await publisher.close();
    await connection.close();
  });

  it("says how long to wait to who asks too often", async () => {
    let refused: Response | undefined;
    for (let i = 0; i <= 120 && !refused; i++) {
      const answer = await fetch(`${url}/user/notifications/stream?session=${DRIVER}`, { headers: signedIn() });
      await answer.body?.cancel();
      if (!answer.ok) refused = answer;
    }
    expect(refused?.status).toBe(429);
    expect(Number(refused?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("logged no model registered twice and no unhandled error", () => {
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
