/*
 * The test fixtures server for the end-to-end tests. Started by Playwright; not part of the app or its build.
 *
 * - Seeds known test accounts, cars, stations, wallets and a plan (seed.ts) into each service's throwaway database, on the
 *   local test MongoDB or PostgreSQL. In the app only the owning service writes its own database.
 * - Runs a mail server on port 4106 that the services send their emails to. Nothing goes any further.
 * - Answers on port 4101:
 *     GET  /health
 *     GET  /__e2e/last-code?email=...  the 6-digit code emailed to that address
 *     POST /__e2e/reset                empty the databases and seed them again
 *
 * Run by Node itself (--experimental-strip-types), so only types that can be erased are used here.
 */
import { createServer as createHttpServer, type ServerResponse } from "node:http";
import { createServer as createTcpServer } from "node:net";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId, type Db } from "mongodb";
import pg from "pg";
import { API_URL, SEED } from "./seed.ts";

const MAIL_PORT = 4106;
const SERVICES = ["user", "auth", "notification", "station", "payment", "chat"] as const;
/** These keep their data in PostgreSQL. */
const PG_SERVICES = ["booking", "charging", "wallet", "subscription"] as const;
/** Only ever these: local throwaway databases. */
const databaseName = (service: (typeof SERVICES)[number] | (typeof PG_SERVICES)[number]) => `evspot_${service}_e2e_test`;

const client = new MongoClient("mongodb://127.0.0.1:27018", { serverSelectionTimeoutMS: 5000 });
const db = (service: (typeof SERVICES)[number]): Db => client.db(databaseName(service));

const POSTGRES = "postgresql://postgres@127.0.0.1:5433";
const pools = Object.fromEntries(PG_SERVICES.map((s) => [s, new pg.Pool({ connectionString: `${POSTGRES}/${databaseName(s)}` })])) as Record<(typeof PG_SERVICES)[number], pg.Pool>;

/** Made before the services start, which make their own tables. */
async function createPostgresDatabases(): Promise<void> {
  const admin = new pg.Client({ connectionString: `${POSTGRES}/postgres` });
  await admin.connect();
  for (const service of PG_SERVICES) {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [databaseName(service)]);
    if (!rowCount) await admin.query(`CREATE DATABASE ${databaseName(service)}`);
  }
  await admin.end();
}

/** False until the service has started once: there is nothing to empty or seed. */
const hasTable = async (pool: pg.Pool, table: string): Promise<boolean> => (await pool.query("SELECT to_regclass($1) AS name", [table])).rows[0].name !== null;

/** Empties every service's database, keeping collections and indexes (each service builds them at startup). */
async function empty(): Promise<void> {
  for (const service of SERVICES) {
    for (const collection of await db(service).collections()) await collection.deleteMany({});
  }
  for (const pool of Object.values(pools)) {
    const { rows } = await pool.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    if (rows.length) await pool.query(`TRUNCATE ${rows.map((r) => r.tablename).join(", ")}`);
  }
}

interface Account {
  name: string;
  email: string;
  password: string;
  role: "user" | "owner" | "admin";
  phone?: string;
  ownerStatus?: "approved";
}

/** The person in the user service's database and, under the same id, the password in the auth service's. */
async function account({ name, email, password, role, phone, ownerStatus }: Account): Promise<ObjectId> {
  const _id = new ObjectId();
  const now = new Date();
  const state = { role, ...(ownerStatus ? { ownerStatus } : {}) };
  await db("user")
    .collection("users")
    // Already told of this state, so no notice is owed.
    .insertOne({
      _id,
      name,
      email,
      ...(phone ? { phone } : {}),
      ...state,
      blocked: false,
      superAdmin: false,
      emailVerified: true,
      syncVersion: 1,
      syncedVersion: 1,
      noticed: { ...state, blocked: false },
      createdAt: now,
      updatedAt: now,
    });
  // The lowest bcrypt cost: these are test passwords.
  const passwordHash = await bcrypt.hash(password, 4);
  await db("auth").collection("auth_credentials").insertOne({ _id, email, passwordHash, emailVerified: true, createdAt: now, updatedAt: now });
  return _id;
}

async function car(userId: ObjectId): Promise<void> {
  const now = new Date();
  await db("user")
    .collection("user_cars")
    .insertOne({ userId, ...SEED.car, createdAt: now, updatedAt: now });
}

const newId = () => new ObjectId().toHexString();

/** Money in this account's wallet, as a top-up would have left it. */
async function wallet(userId: ObjectId, rupees: number): Promise<void> {
  if (rupees <= 0 || !(await hasTable(pools.wallet, "wallets"))) return;
  const amountPaise = rupees * 100;
  await pools.wallet.query("INSERT INTO wallets (id, user_id, balance_paise) VALUES ($1, $2, $3)", [newId(), String(userId), amountPaise]);
  await pools.wallet.query("INSERT INTO wallet_transactions (id, user_id, type, direction, amount_paise, balance_after_paise, note) VALUES ($1, $2, 'topup', 'credit', $3, $3, 'Money added')", [
    newId(),
    String(userId),
    amountPaise,
  ]);
}

/** A live fixed plan, so the owner's stations are on the map and bookable, as for a paying owner. */
async function plan(ownerId: ObjectId): Promise<void> {
  if (!(await hasTable(pools.subscription, "owner_subscriptions"))) return;
  const DAY = 24 * 60 * 60 * 1000;
  await pools.subscription.query(
    `INSERT INTO owner_subscriptions (id, owner_id, plan_type, status, pricing, payment_status, renewal_status, start_date, expiry_date)
     VALUES ($1, $2, 'fixed', 'active', $3, 'paid', 'scheduled', $4, $5)`,
    [newId(), String(ownerId), JSON.stringify({ planVersion: 1, monthlyAmountPaise: 50_000 }), new Date(Date.now() - DAY), new Date(Date.now() + 365 * DAY)],
  );
}

async function station(data: Record<string, unknown> & { reviewedAt?: Date }): Promise<void> {
  const now = new Date();
  await db("station")
    .collection("stations")
    .insertOne({
      blocked: false,
      blockReason: "",
      reviewNote: "",
      status: "available",
      reviewHistory: [],
      ...data,
      syncVersion: 1,
      syncedVersion: 1,
      noticed: { blocked: false, ...(data.reviewedAt ? { reviewedAt: data.reviewedAt } : {}) },
      createdAt: now,
      updatedAt: now,
    });
}

async function seed(): Promise<void> {
  await empty();
  const { admin, owner, driver, secondDriver, emptyWalletDriver, approvedStation, pendingStation, secondPendingStation } = SEED;

  await account({ ...admin, role: "admin" });
  const ownerId = await account({ ...owner, role: "owner", ownerStatus: "approved" });
  await plan(ownerId);
  for (const d of [driver, secondDriver, emptyWalletDriver]) {
    const userId = await account({ name: d.name, email: d.email, password: d.password, role: "user" });
    await car(userId);
    await wallet(userId, d.walletRupees);
  }

  const { tariffRupees, ...approved } = approvedStation;
  const reviewedAt = new Date();
  await station({
    ...approved,
    tariffPaisePerKwh: tariffRupees * 100,
    ownerId,
    connectors: [{ type: "CCS2", powerKw: 50 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    reviewedAt,
    reviewHistory: [{ decision: "approved", note: "", reviewedAt }],
  });
  await station({ ...pendingStation, ownerId, connectors: [{ type: "Type 2", powerKw: 22 }], providerType: "house_owner", reviewStatus: "pending" });
  await station({ ...secondPendingStation, ownerId, connectors: [{ type: "CCS2", powerKw: 30 }], providerType: "station_owner", reviewStatus: "pending" });
}

/** The newest email per address. */
const inbox = new Map<string, string>();

/** A tiny SMTP server: takes what the services send and keeps it. */
const mail = createTcpServer((socket) => {
  let buffer = "";
  let recipients: string[] = [];
  let message: string[] | null = null;
  const say = (line: string) => socket.write(`${line}\r\n`);
  const take = (line: string) => {
    if (message) {
      if (line !== ".") return void message.push(line);
      for (const to of recipients) inbox.set(to, message.join("\n"));
      message = null;
      recipients = [];
      return say("250 kept");
    }
    const command = line.slice(0, 4).toUpperCase();
    if (command === "RCPT") recipients.push((/<([^>]*)>/.exec(line)?.[1] ?? "").toLowerCase());
    if (command === "DATA") {
      message = [];
      return say("354 go on");
    }
    if (command === "QUIT") {
      say("221 bye");
      return void socket.end();
    }
    say("250 ok");
  };
  socket.on("error", () => socket.destroy());
  socket.on("data", (d) => {
    buffer += d.toString("utf8");
    for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      take(line);
    }
  });
  say("220 mail sink");
});

const reply = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const http = createHttpServer((req, res) => {
  const url = new URL(req.url ?? "/", API_URL);
  if (req.method === "GET" && url.pathname === "/health") return reply(res, 200, { success: true });
  if (req.method === "GET" && url.pathname === "/__e2e/last-code") {
    const email = (url.searchParams.get("email") ?? "").toLowerCase();
    const code = inbox.get(email)?.match(/code is: (\d{6})/)?.[1];
    if (!code) return reply(res, 404, { success: false, message: `No code was emailed to ${email}.` });
    return reply(res, 200, { success: true, data: { code } });
  }
  if (req.method === "POST" && url.pathname === "/__e2e/reset") {
    seed().then(
      () => reply(res, 200, { success: true }),
      (e: unknown) => {
        console.error("[e2e] reset failed", e);
        reply(res, 500, { success: false });
      },
    );
    return;
  }
  reply(res, 404, { success: false });
});

await client.connect();
await createPostgresDatabases();
await seed();
await new Promise<void>((resolve) => mail.listen(MAIL_PORT, "127.0.0.1", resolve));
http.listen(Number(new URL(API_URL).port), () => console.log(`[e2e] test server on ${API_URL}`));

const shutdown = async () => {
  http.close();
  mail.close();
  await empty().catch(() => undefined);
  await client.close().catch(() => undefined);
  await Promise.all(Object.values(pools).map((p) => p.end().catch(() => undefined)));
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
