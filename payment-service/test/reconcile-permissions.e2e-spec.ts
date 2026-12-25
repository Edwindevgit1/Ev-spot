/*
 * The report's command against a database that enforces permissions: its own throwaway mongod with authentication on
 * (skipped where there is no mongod to start). A user who may only `find` can run it, so it needs to write nothing, and the
 * database, not the code, is what refuses a write. A stand-in answers for the services that own the other records.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listen } from "./utils/fake-users";

const hasMongod = (() => {
  try {
    execFileSync("mongod", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const DB = "evspot_reconciliation_auth_payment_test";
const PASSWORD = "throwaway-s3cret";
const COLLECTIONS = ["subscription_payments", "gateway_capture_reviews", "revenue_entries", "commission_transactions"];
const { EJSON, ObjectId } = mongoose.mongo.BSON;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createSocket();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

describe.skipIf(!hasMongod)("database permissions", () => {
  let mongod: ChildProcess;
  let dir: string;
  let port: number;
  let services: Server;
  let servicesUrl: string;
  const uri = (user: string, password = PASSWORD) => `mongodb://${user}:${password}@127.0.0.1:${port}/${DB}?authSource=admin&serverSelectionTimeoutMS=5000`;
  /** With the driver itself: the test setup lets mongoose open nothing but a *_test database, and this mongod is the test's own. */
  const connect = async (url: string) => {
    const client = await new mongoose.mongo.MongoClient(url).connect();
    return { db: client.db(), getClient: () => client, close: () => client.close() };
  };

  beforeAll(async () => {
    // One wallet whose balance has no history behind it, so there is something to find.
    const wallet = { _id: new ObjectId(), userId: new ObjectId(), balancePaise: 500, updatedAt: new Date(0) };
    services = createServer((req, res) => {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        const count = req.url?.endsWith("/records.count");
        const result = count ? 1 : req.url === "/internal/wallet/records.wallets" ? [wallet] : [];
        res.writeHead(200, { "content-type": "application/json" }).end(EJSON.stringify({ ok: true, result }, { relaxed: true }));
      });
    });
    servicesUrl = await listen(services);

    dir = mkdtempSync(join(tmpdir(), "evspot-auth-"));
    port = await freePort();
    mongod = spawn("mongod", ["--auth", "--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1", "--nounixsocket"], { stdio: "ignore" });
    // The first user is made through the localhost exception; after it, everything needs a login.
    const first = await connect(`mongodb://127.0.0.1:${port}/admin?serverSelectionTimeoutMS=20000`);
    await first.db.command({ createUser: "root", pwd: PASSWORD, roles: ["root"] });
    await first.close();

    const root = await connect(uri("root"));
    const admin = root.getClient().db("admin");
    await admin.command({ createRole: "reconcileFindOnly", privileges: COLLECTIONS.map((collection) => ({ resource: { db: DB, collection }, actions: ["find"] })), roles: [] });
    await admin.command({ createUser: "findonly", pwd: PASSWORD, roles: ["reconcileFindOnly"] });
    await admin.command({ createUser: "reader", pwd: PASSWORD, roles: [{ role: "read", db: DB }] });
    await admin.command({ createUser: "writer", pwd: PASSWORD, roles: [{ role: "readWrite", db: DB }] });
    await root.close();
  }, 60_000);

  afterAll(async () => {
    services?.close();
    if (mongod && mongod.exitCode === null) {
      const gone = new Promise((r) => mongod.once("exit", r));
      mongod.kill();
      await gone;
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const cli = (url: string, ...args: string[]) =>
    promisify(execFile)("npx", ["tsx", "src/scripts/reconcile.ts", ...args], {
      env: {
        ...process.env,
        APP_ENV: "test",
        JWT_ACCESS_SECRET: "reconcile-test-secret-reconcile-test-secret",
        MONGODB_URI: url,
        WALLET_SERVICE_URL: servicesUrl,
        BOOKING_SERVICE_URL: servicesUrl,
        SUBSCRIPTION_SERVICE_URL: servicesUrl,
      },
    }).then(
      (r) => ({ code: 0, out: r.stdout, err: r.stderr }),
      (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout, err: e.stderr }),
    );

  it.each(["findonly", "reader"])(
    "runs as %s, who the database does not let write",
    async (user) => {
      const run = await cli(uri(user), "--require-read-only", "--json");
      expect(run.code, run.err).toBe(2);
      expect((JSON.parse(run.out.slice(run.out.indexOf("{"))) as { findings: { code: string }[] }).findings.map((f) => f.code)).toEqual(["balance_mismatch"]);
      expect(run.err).not.toContain("Warning");

      const connection = await connect(uri(user));
      const payments = connection.db.collection("subscription_payments");
      for (const write of [
        () => payments.insertOne({}),
        () => payments.updateOne({}, { $set: { status: "paid" } }),
        () => payments.deleteOne({}),
        () => payments.createIndex({ status: 1 }),
        () => payments.drop(),
      ]) {
        await expect(write()).rejects.toMatchObject({ codeName: "Unauthorized" });
      }
      await connection.close();
    },
    60_000,
  );

  it("refuses a user who can write when read-only is required, and warns otherwise", async () => {
    const required = await cli(uri("writer"), "--require-read-only");
    expect(required.code).toBe(1);
    expect(required.err).toMatch(/Not run: this database user can also write \(.*insert.*remove.*update/);
    expect(required.out).toBe("");
    const warned = await cli(uri("writer"));
    expect(warned.code).toBe(2);
    expect(warned.err).toContain("Warning: this database user can also write");
  }, 60_000);

  it("prints no password, user name or address when it cannot log in", async () => {
    const run = await cli(uri("findonly", "wrong-passw0rd"), "--require-read-only");
    expect(run.code).toBe(1);
    for (const secret of ["wrong-passw0rd", "findonly", "127.0.0.1"]) expect(run.out + run.err).not.toContain(secret);
  }, 60_000);

  it("refuses more records than the limit, and options it does not know", async () => {
    expect((await cli(uri("findonly"), "--max-records=0")).err).toContain("more than the limit of 0");
    const typo = await cli(uri("findonly"), "--require-readonly");
    expect(typo).toMatchObject({ code: 1, out: "" });
    expect(typo.err).toContain("Unknown or incomplete option");
  }, 60_000);
});
