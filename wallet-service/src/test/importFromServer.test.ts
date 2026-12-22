/* Bringing the server's wallets over: it copies them exactly, only adds, and stops when the two sides disagree. */
import mongoose, { type Connection } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { importFromServer } from "../services/migration/importFromServer";
import { assertTestDatabase } from "./testDatabase";

const uri = (name: string) => `mongodb://127.0.0.1:27018/${name}`;
const { ObjectId } = mongoose.Types;
let source: Connection;
let target: Connection;

beforeAll(async () => {
  for (const name of ["evspot_wallet_import_source_test", "evspot_wallet_import_target_test"]) assertTestDatabase(uri(name));
  source = await mongoose.createConnection(uri("evspot_wallet_import_source_test")).asPromise();
  target = await mongoose.createConnection(uri("evspot_wallet_import_target_test")).asPromise();
});
afterAll(async () => {
  for (const c of [source, target]) {
    await c.dropDatabase();
    await c.close();
  }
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
const count = async (c: Connection) => [await c.db!.collection("wallets").countDocuments(), await c.db!.collection("wallet_transactions").countDocuments()];
const marker = async () => await target.db!.collection<{ _id: string; source: string }>("wallet_meta").findOne({ _id: "wallets-ready" });

beforeEach(async () => {
  await source.dropDatabase();
  await target.dropDatabase();
  await source.db!.collection("wallets").insertOne({ ...wallet });
  await source.db!.collection("wallet_transactions").insertMany(lines.map((l) => ({ ...l })));
});

describe("importing the server's wallets", () => {
  it("says what it would do and writes nothing until asked", async () => {
    const report = await importFromServer(source, target, false);
    expect(report).toMatchObject({ status: "planned", wallets: { server: 1, toCopy: 1 }, lines: { server: 2, toCopy: 2 }, balancePaise: 12_345, conflicts: [] });
    expect(await count(target)).toEqual([0, 0]);
    expect(await marker()).toBeNull();
  });

  it("copies every document as it is, marks the database ready, and does nothing the second time", async () => {
    expect((await importFromServer(source, target, true)).status).toBe("done");
    expect(await target.db!.collection("wallets").findOne({})).toEqual(await source.db!.collection("wallets").findOne({}));
    expect(await target.db!.collection("wallet_transactions").find().sort({ _id: 1 }).toArray()).toEqual(await source.db!.collection("wallet_transactions").find().sort({ _id: 1 }).toArray());
    expect(await marker()).toMatchObject({ source: "import" });
    expect((await target.db!.collection("wallets").indexes()).some((i) => i.unique)).toBe(true);
    expect(await count(source)).toEqual([1, 2]);

    // The balance has moved on here since; the server's old copy must not come back over it.
    await target.db!.collection("wallets").updateOne({}, { $inc: { balancePaise: -345 } });
    expect((await importFromServer(source, target, true)).status).toBe("already_imported");
    expect((await target.db!.collection("wallets").findOne({}))!.balancePaise).toBe(12_000);
  });

  it("finishes a copy that stopped half way", async () => {
    await target.db!.collection("wallets").insertOne({ ...wallet });
    const report = await importFromServer(source, target, true);
    expect(report).toMatchObject({ status: "done", wallets: { alreadyHere: 1, toCopy: 0 }, lines: { toCopy: 2 } });
    expect(await count(target)).toEqual([1, 2]);
  });

  it.each([
    ["a different wallet for the same account", { _id: new ObjectId(), userId, balancePaise: 5 }],
    ["the same wallet with another balance", { ...wallet, balancePaise: 5 }],
    ["a wallet the server does not know", { _id: new ObjectId(), userId: new ObjectId(), balancePaise: 500 }],
  ])("stops before writing when this database holds %s", async (_name, there) => {
    await target.db!.collection("wallets").insertOne({ ...there });
    const report = await importFromServer(source, target, true);
    expect(report.status).toBe("conflicts");
    expect(await count(target)).toEqual([1, 0]);
    expect(await marker()).toBeNull();
  });
});
