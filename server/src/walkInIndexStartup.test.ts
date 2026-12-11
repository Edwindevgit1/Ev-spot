/*
 * Startup guarantee for the walk-in request-key index (Phase 6a): the real server (src/server.ts, as a child process) does
 * not accept a connection until the index exists exactly as required, and does not start at all when it cannot be made.
 * Throwaway MongoDB only (a local *_test database).
 */
import { spawn } from "node:child_process";
import { connect as tcpConnect, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Booking } from "./modules/booking/models/booking.model.js";
import { ensureWalkInIndexes, isRequestKeyIndex, WalkIn } from "./modules/walkin/models/walkIn.model.js";

const DB = "mongodb://127.0.0.1:27018/evspot_walkin_startup_test";
const SERVER_DIR = fileURLToPath(new URL("..", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const KEY_INDEX = "userId_1_clientRequestId_1";

beforeAll(async () => {
  await mongoose.connect(DB);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
});

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
const accepts = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const c = tcpConnect({ port, host: "127.0.0.1" });
    c.once("connect", () => {
      c.destroy();
      resolve(true);
    });
    c.once("error", () => resolve(false));
  });
const walkInIndexes = async () => (await WalkIn.collection.indexes()) as { name?: string; key: Record<string, unknown>; unique?: boolean; partialFilterExpression?: Record<string, unknown> }[];
/** An index under the request-key index's own name, but not unique: what a manual or older build could have left. */
const plantConflictingIndex = () => WalkIn.collection.createIndex({ userId: 1, clientRequestId: 1 }, { name: KEY_INDEX });

/** Starts the real server against the test database, as `npm start` would (only the environment differs). */
function startServer(port: number) {
  const child = spawn(TSX, ["src/server.ts"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      MONGODB_URI: DB,
      JWT_ACCESS_SECRET: "startup-test-secret-startup-test-secret",
      CLIENT_URL: "http://localhost:5999",
      SMTP_HOST: "",
      GOOGLE_CLIENT_ID: "",
      PAYMENT_GATEWAY_SECRET: "startup-test-gateway-secret",
      LOG_LEVEL: "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr.on("data", (d: Buffer) => (output += d.toString()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, exited, output: () => output };
}

describe("ensureWalkInIndexes (the startup step)", () => {
  it("on an empty database builds the request-key index as required, and running it again changes nothing", async () => {
    await ensureWalkInIndexes();
    const first = await walkInIndexes();
    expect(first.some(isRequestKeyIndex)).toBe(true);
    await ensureWalkInIndexes();
    expect((await walkInIndexes()).map((i) => i.name).sort()).toEqual(first.map((i) => i.name).sort());
  });

  it("keeps every existing walk-in index, including one it does not know", async () => {
    await WalkIn.collection.createIndex({ stationCode: 1 }, { name: "kept_by_hand" });
    await WalkIn.collection.createIndex({ userId: 1, active: 1 }, { unique: true, partialFilterExpression: { active: true } });
    await ensureWalkInIndexes();
    const names = (await walkInIndexes()).map((i) => i.name);
    expect(names).toEqual(expect.arrayContaining(["kept_by_hand", "userId_1_active_1", "stationId_1_chargerIndex_1", KEY_INDEX]));
  });

  it("throws when the request-key index exists but is not unique: it never reports success without the guarantee", async () => {
    await plantConflictingIndex();
    await expect(ensureWalkInIndexes()).rejects.toThrow();
    expect((await walkInIndexes()).some(isRequestKeyIndex)).toBe(false);
  });
});

describe("the real server's startup", () => {
  it("when the request-key index cannot be made: start fails, the process exits 1, and the port never accepts a connection", async () => {
    await plantConflictingIndex();
    const port = await freePort();
    const server = startServer(port);
    let acceptedOnce = false;
    let code: number | null | undefined;
    void server.exited.then((c) => (code = c));
    const deadline = Date.now() + 45_000;
    while (code === undefined && Date.now() < deadline) {
      if (await accepts(port)) acceptedOnce = true;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (code === undefined) server.child.kill("SIGKILL");
    expect(code).toBe(1);
    expect(acceptedOnce).toBe(false);
    expect(server.output()).toMatch(/Failed to start/);
    expect(server.output()).not.toMatch(/listening on/);
  }, 60_000);

  it("on a clean database: when the port first accepts a connection the index is already there as required, and the booking indexes too", async () => {
    const port = await freePort();
    const server = startServer(port);
    try {
      const deadline = Date.now() + 45_000;
      let up = false;
      while (!up && Date.now() < deadline) {
        up = await accepts(port);
        if (!up) await new Promise((r) => setTimeout(r, 50));
      }
      expect(up).toBe(true);
      // Read straight after the first accepted connection: listen() only runs after the index step finished.
      expect((await walkInIndexes()).some(isRequestKeyIndex)).toBe(true);
      const bookingIndexes = (await Booking.collection.indexes()).map((i) => i.name);
      expect(bookingIndexes).toEqual(expect.arrayContaining(["userId_1_clientRequestId_1"]));
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      expect(health.status).toBe(200);
      expect(server.output()).toMatch(/listening on/);
    } finally {
      server.child.kill("SIGTERM");
      await server.exited;
    }
  }, 60_000);
});
