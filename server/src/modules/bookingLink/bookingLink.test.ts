/*
 * The endpoints the booking service calls: the key, the fixed list of operations, ids and times surviving the trip, the
 * guard for fees held before the booking service existed, and the read-only copy of bookings.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, env, createAccount } = await setupIntegration("evspot_booking_link_test");
const { Booking } = await import("../booking/models/booking.model.js");
const { Car } = await import("../car/models/car.model.js");
const { Wallet, WalletTransaction } = await import("../wallet/models/wallet.model.js");

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const KEY = "x-evspot-service-key";

async function post(path: string, body: unknown, key = env.internalServiceKey) {
  return await request(app)
    .post(path)
    .set(KEY, key)
    .set("content-type", "application/json")
    .send(EJSON.stringify(body as Record<string, unknown>, { relaxed: true }));
}
/** One operation, as the booking service calls it. */
async function call(operation: string, ...args: unknown[]) {
  const res = await post(`/internal/core/${operation}`, { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) });
  const answer = res.status === 200 ? (EJSON.parse(res.text, { relaxed: true }) as { ok: boolean; result?: any; error?: { status: number; code: string } }) : undefined;
  return { status: res.status, answer };
}
const funded = async (userId: string, balancePaise: number) => Wallet.create({ userId, balancePaise });

describe("core operations", () => {
  it("need the service key, on every address", async () => {
    for (const path of ["/internal/core/wallet.markerSeq", "/internal/sessions/sync"]) {
      expect((await post(path, {}, "")).status).toBe(401);
      expect((await post(path, {}, "wrong-key-wrong-key-wrong-key-wrong-key")).status).toBe(401);
    }
  });

  it("are a fixed list: the unkeyed money operations and anything else are not offered", async () => {
    for (const name of ["wallet.pay", "wallet.refund", "wallet.earn", "wallet.topUp", "constructor", "wallet.__proto__"]) expect((await call(name)).status, name).toBe(404);
    expect((await post("/internal/core/wallet.markerSeq", { args: {} })).status).toBe(400);
    expect((await post("/internal/core/wallet.markerSeq", { count: 99, args: {} })).status).toBe(400);
  });

  it("take a keyed fee once, and answer a refusal as a result", async () => {
    const { id: userId } = await createAccount();
    await funded(userId, 5000);
    const bookingId = new ObjectId();
    const first = await call("wallet.payForRequest", userId, 3000, bookingId, "link-key-0000000001", 1);
    const again = await call("wallet.payForRequest", userId, 3000, bookingId, "link-key-0000000001", 1);
    expect([first.answer!.result.status, again.answer!.result.status]).toEqual(["paid", "paid"]);
    expect(again.answer!.result.transactionId).toBe(first.answer!.result.transactionId);
    expect((await Wallet.findOne({ userId }))!.balancePaise).toBe(2000);
    // The booking id arrived as an id, not as text.
    expect(await WalletTransaction.countDocuments({ userId, bookingId: new mongoose.Types.ObjectId(bookingId.toString()) })).toBe(1);

    const poor = await call("wallet.payForRequest", userId, 3000, new ObjectId(), "link-key-0000000002", 1);
    expect(poor.answer).toMatchObject({ ok: false, error: { status: 400, code: "INSUFFICIENT_BALANCE" } });
  });

  it("answer a broken operation with its kind, never its data", async () => {
    vi.spyOn(Wallet, "findOne").mockImplementationOnce(() => {
      throw Object.assign(new Error('E11000 dup key: { userId: ObjectId("0123456789abcdef01234567") }'), { name: "MongoServerError", code: 11000, codeName: "DuplicateKey" });
    });
    const { status, answer } = await call("wallet.requestHoldState", new ObjectId().toString(), "link-key-0000000003");
    expect(status).toBe(200);
    expect(answer).toEqual({ ok: false, fault: { name: "MongoServerError", codeName: "DuplicateKey", code: 11000, message: "E11000 dup key: <details>" } });
    vi.restoreAllMocks();
  });

  it("answer a car with its ids kept, and only to its own driver", async () => {
    const [mine, other] = [(await createAccount()).id, (await createAccount()).id];
    const car = await Car.create({ userId: mine, nickname: "Nexon", registrationNumber: "KL-07-AA-1111", batteryKwh: 40, connectorType: "CCS2" });
    const found = (await call("cars.findOwned", mine, car.id)).answer!.result;
    expect(found._id).toBeInstanceOf(ObjectId);
    expect(found).toMatchObject({ nickname: "Nexon", connectorType: "CCS2" });
    expect((await call("cars.findOwned", other, car.id)).answer!.result).toBeNull();
  });

  it("do not hand over a fee held for a booking the booking service never had", async () => {
    const { id: userId } = await createAccount();
    await funded(userId, 20_000);
    const [older, sent, unsaved] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const hold = (id: InstanceType<typeof ObjectId>, key: string) => call("wallet.payForRequest", userId, 3000, id, key, 1);
    await hold(older, "older-key-000000001");
    await hold(sent, "sent-key-0000000001");
    await hold(unsaved, "unsaved-key-00000001");
    // One booking from before the split (no version), one the booking service sent; the third was never saved.
    await Booking.collection.insertOne({ _id: new mongoose.Types.ObjectId(older.toString()), userId: new mongoose.Types.ObjectId(userId) });
    await Booking.collection.insertOne({ _id: new mongoose.Types.ObjectId(sent.toString()), userId: new mongoose.Types.ObjectId(userId), mirrorVersion: 2 });

    const later = new Date(Date.now() + 3_600_000);
    const due = (await call("wallet.dueHolds", later, later)).answer!.result as { userId: unknown; requestHolds: { key: string }[] }[];
    const keys = due.filter((w) => String(w.userId) === userId).flatMap((w) => w.requestHolds.map((h) => h.key));
    expect(keys.sort()).toEqual(["sent-key-0000000001", "unsaved-key-00000001"]);
    // The operator's report still lists all three.
    const open = (await call("wallet.openHolds")).answer!.result as { userId: unknown; requestHolds: unknown[] }[];
    expect(open.find((w) => String(w.userId) === userId)!.requestHolds).toHaveLength(3);
  });
});

describe("the copy of bookings", () => {
  const record = (over: Record<string, unknown> = {}) => ({ _id: new ObjectId(), userId: new ObjectId(), status: "pending", startsAt: new Date("2030-01-01T10:00:00Z"), mirrorVersion: 1, ...over });
  const send = (body: unknown) => post("/internal/sessions/sync", body);
  const stored = async (id: unknown) => Booking.collection.findOne({ _id: new mongoose.Types.ObjectId(String(id)) });

  it("keeps the newest version, with ids and times as they are", async () => {
    const first = record();
    expect((await send({ kind: "booking", record: first })).body.data.stored).toBe(true);
    expect((await stored(first._id))!.startsAt).toEqual(first.startsAt);
    expect((await stored(first._id))!.userId.toString()).toBe(first.userId.toString());

    expect((await send({ kind: "booking", record: { ...first, status: "confirmed", mirrorVersion: 3 } })).body.data.stored).toBe(true);
    // An older one arriving late changes nothing.
    expect((await send({ kind: "booking", record: { ...first, status: "pending", mirrorVersion: 2 } })).body.data.stored).toBe(false);
    expect((await stored(first._id))!.status).toBe("confirmed");
  });

  it("replaces a record from before the booking service, and takes two bookings of one slot in either order", async () => {
    const older = record({ mirrorVersion: undefined, status: "confirmed" });
    await Booking.collection.insertOne({ _id: new mongoose.Types.ObjectId(older._id.toString()), status: "confirmed" });
    await send({ kind: "booking", record: { ...older, status: "completed", mirrorVersion: 1 } });
    expect((await stored(older._id))!.status).toBe("completed");

    const slot = { stationId: new ObjectId(), chargerIndex: 0, holdsSlot: true };
    for (const r of [record(slot), record(slot)]) expect((await send({ kind: "booking", record: r })).status).toBe(200);
  });

  it("takes a record larger than a browser may send, and walk-ins too", async () => {
    const big = record({ issues: Array.from({ length: 100 }, () => ({ kind: "other", note: "x".repeat(300) })) });
    expect((await send({ kind: "booking", record: big })).status).toBe(200);
    expect((await send({ kind: "walk_in", record: record() })).status).toBe(200);
  });

  it("refuses anything that is not a versioned booking or walk-in", async () => {
    for (const body of [{}, { kind: "wallet", record: record() }, { kind: "booking", record: record({ _id: "abc" }) }, { kind: "booking", record: record({ mirrorVersion: undefined }) }]) {
      expect((await send(body)).status).toBe(400);
    }
  });
});
