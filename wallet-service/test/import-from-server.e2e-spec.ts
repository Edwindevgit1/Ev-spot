/* Bringing the server's wallets over: it copies them exactly, only adds, and stops when the two sides disagree. */
import { ObjectId } from "bson";
import { type Db, MongoClient } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../src/database/database.service";
import { importFromServer } from "../src/legacy-import/import-from-server";
import { WalletRelationalRepository } from "../src/wallets/infrastructure/persistence/relational/repositories/wallet.repository";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./utils/test-postgres";

/* The source is MongoDB: what the old server (and this service, before) kept the wallets in. */
const SOURCE = "mongodb://127.0.0.1:27018/evspot_wallet_import_source_test";
const url = testDatabaseUrl("evspot_wallet_import_target_test");
const mongo = new MongoClient(SOURCE);
let source: Db;
let database: DatabaseService;

beforeAll(async () => {
  await mongo.connect();
  source = mongo.db();
});
afterAll(async () => {
  await source.dropDatabase();
  await mongo.close();
  await database.onApplicationShutdown();
  await dropTestDatabase(url);
});

const userId = new ObjectId();
const wallet = { _id: new ObjectId(), userId, balancePaise: 12_345, markerSeq: 4, requestHolds: [{ key: "k1", state: "held", at: new Date("2026-01-02T03:04:05Z") }] };
const line = (over: object = {}) => ({
  _id: new ObjectId(),
  userId,
  type: "topup",
  direction: "credit",
  amountPaise: 12_345,
  balanceAfterPaise: 12_345,
  createdAt: new Date("2026-01-02T03:04:05Z"),
  ...over,
});
const lines = [line(), line({ type: "booking", direction: "debit", requestKey: "k1" })];
const count = async () => {
  const { rows } = await database.query("SELECT (SELECT count(*) FROM wallets) AS wallets, (SELECT count(*) FROM wallet_transactions) AS lines");
  return [rows[0].wallets, rows[0].lines];
};
const marker = async () => (await database.query("SELECT source FROM wallet_meta")).rows[0] ?? null;
/** A wallet already here before the import. */
const here = (w: { _id: ObjectId; userId: ObjectId; balancePaise: number; markerSeq?: number; requestHolds?: object[] }) =>
  database.query("INSERT INTO wallets (id, user_id, balance_paise, marker_seq, request_holds, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)", [
    w._id.toString(),
    w.userId.toString(),
    w.balancePaise,
    w.markerSeq ?? 0,
    JSON.stringify(w.requestHolds ?? []),
    w._id.getTimestamp(),
  ]);

beforeEach(async () => {
  await database?.onApplicationShutdown();
  await createTestDatabase(url);
  database = new DatabaseService(new ConfigService({ database: { url } }));
  await database.createSchema();
  await source.dropDatabase();
  await source.collection("wallets").insertOne({ ...wallet });
  await source.collection("wallet_transactions").insertMany(lines.map((l) => ({ ...l })));
});

describe("importing the wallets from MongoDB", () => {
  it("says what it would do and writes nothing until asked", async () => {
    const report = await importFromServer(database, source, false);
    expect(report).toMatchObject({ status: "planned", wallets: { server: 1, toCopy: 1 }, lines: { server: 2, toCopy: 2 }, balancePaise: 12_345, conflicts: [] });
    expect(await count()).toEqual([0, 0]);
    expect(await marker()).toBeNull();
  });

  it("copies every record as it is, marks the database ready, and does nothing the second time", async () => {
    expect((await importFromServer(database, source, true)).status).toBe("done");
    const repository = new WalletRelationalRepository(database);
    expect(await repository.balanceOf(userId.toString())).toBe(12_345);
    expect(await repository.markerSeq(userId.toString())).toBe(4);
    expect(await repository.holdEntry(userId.toString(), "k1")).toEqual({ key: "k1", state: "held", at: new Date("2026-01-02T03:04:05Z") });
    const copied = await repository.listTransactions(userId.toString());
    expect(copied.map((l) => l._id.toString()).sort()).toEqual(lines.map((l) => l._id.toString()).sort());
    expect(copied.find((l) => l.requestKey === "k1")).toMatchObject({ type: "booking", direction: "debit", amountPaise: 12_345, createdAt: new Date("2026-01-02T03:04:05Z") });
    expect(await marker()).toEqual({ source: "import" });
    expect(await source.collection("wallet_transactions").countDocuments()).toBe(2);

    // The balance has moved on here since; the old copy must not come back over it.
    await database.query("UPDATE wallets SET balance_paise = balance_paise - 345");
    expect((await importFromServer(database, source, true)).status).toBe("already_imported");
    expect(await repository.balanceOf(userId.toString())).toBe(12_000);
  });

  it("finishes a copy that stopped half way", async () => {
    await importFromServer(database, source, true);
    await database.query("DELETE FROM wallet_transactions; DELETE FROM wallet_meta");
    const report = await importFromServer(database, source, true);
    expect(report).toMatchObject({ status: "done", wallets: { alreadyHere: 1, toCopy: 0 }, lines: { toCopy: 2 } });
    expect(await count()).toEqual([1, 2]);
  });

  it.each([
    ["a different wallet for the same account", { _id: new ObjectId(), userId, balancePaise: 5 }],
    ["the same wallet with another balance", { ...wallet, balancePaise: 5 }],
    ["a wallet the source does not know", { _id: new ObjectId(), userId: new ObjectId(), balancePaise: 500 }],
  ])("stops before writing when this database holds %s", async (_name, there) => {
    await here(there);
    const report = await importFromServer(database, source, true);
    expect(report.status).toBe("conflicts");
    expect(await count()).toEqual([1, 0]);
    expect(await marker()).toBeNull();
  });
});
