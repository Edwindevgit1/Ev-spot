/*
 * Optional request keys on POST /walk-ins (Phase 6a): what the agent service sends so that a repeated or delayed request
 * returns the walk-in it made instead of making another. Requests without a key behave exactly as before. Real app,
 * throwaway MongoDB.
 */
import { pool } from "../../config/db";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_walkin_idempotency_test");
const { WalkIn } = await import("./models/walkIn.model");
const { Station } = await import("../../../../station-service/src/models/station/station.model");
const { Wallet, WalletTransaction } = await import("../../../../wallet-service/src/test/walletModels");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");

let plate = 1000;
async function stationOf(ownerId: string, name = "Kochi Central") {
  return await Station.create({
    ownerId,
    code: `EVS-${Math.floor(100000 + Math.random() * 899999)}`,
    name,
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
  });
}
async function driverWithCar() {
  const driver = await signedIn();
  const car = await driver.agent
    .post("/cars")
    .send({ nickname: "Nexon EV", registrationNumber: `KL-07-WI-${++plate}`, batteryKwh: 40, connectorType: "CCS2" })
    .expect(201);
  return { ...driver, carId: car.body.data.car.id as string };
}
async function setup() {
  const { account: owner } = await signedIn({ role: "owner" });
  const station = await stationOf(owner.id);
  return { owner, station, driver: await driverWithCar() };
}
const key = (n: number) => `walkin-key-${String(n).padStart(8, "0")}-abcdef`;
let n = 0;
const nextKey = () => key(++n);
const ask = (d: Awaited<ReturnType<typeof driverWithCar>>, body: Record<string, unknown>) => d.agent.post("/walk-ins").send(body);
const walkInsOf = (userId: string) => WalkIn.countDocuments({ userId });
const ownerNotices = (ownerId: string) => Notification.countDocuments({ userId: ownerId, title: "New walk-in" });

describe("a request key makes the request idempotent for this driver", () => {
  it("the same key and the same station and car return the walk-in it made (200, replayed); the owner is told once", async () => {
    const { owner, station, driver } = await setup();
    const k = nextKey();
    const first = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    expect(first.status).toBe(201);
    expect(first.body.data.replayed).toBe(false);
    expect(first.body.data.walkIn).toMatchObject({ status: "requested", active: true, clientRequestId: k });

    const again = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    expect(again.status).toBe(200);
    expect(again.body.data.replayed).toBe(true);
    expect(again.body.data.walkIn.id).toBe(first.body.data.walkIn.id);
    expect(await walkInsOf(driver.account.id)).toBe(1);
    expect(await ownerNotices(owner.id)).toBe(1);
  });

  it("ids are compared normalised: the same ids in another case are the same request", async () => {
    const { station, driver } = await setup();
    const k = nextKey();
    const first = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    const again = await ask(driver, { stationId: station.id.toUpperCase(), carId: driver.carId.toUpperCase(), clientRequestId: k });
    expect(again.status).toBe(200);
    expect(again.body.data.walkIn.id).toBe(first.body.data.walkIn.id);
  });

  it("a delayed repeat after the walk-in has ended still returns it, and makes no new one", async () => {
    const { station, driver } = await setup();
    const k = nextKey();
    const first = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    await driver.agent.post(`/walk-ins/${first.body.data.walkIn.id}/cancel`).expect(200);

    const late = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    expect(late.status).toBe(200);
    expect(late.body.data).toMatchObject({ replayed: true, walkIn: { id: first.body.data.walkIn.id, status: "cancelled", active: false } });
    expect(await walkInsOf(driver.account.id)).toBe(1);
    // A new request, with a new key, is a new walk-in.
    expect((await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: nextKey() })).status).toBe(201);
    expect(await walkInsOf(driver.account.id)).toBe(2);
  });

  it("a delayed repeat still returns the walk-in after the station stopped taking requests and the car was removed (not a 404)", async () => {
    const { station, driver } = await setup();
    const k = nextKey();
    const first = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k }).expect(201);
    await Station.updateOne({ _id: station.id }, { $set: { reviewStatus: "rejected" } });
    await driver.agent.delete(`/cars/${driver.carId}`).expect(200);
    // A request without the key is now refused: the station is no longer offered.
    expect((await ask(driver, { stationId: station.id, carId: driver.carId })).status).toBe(404);
    const late = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    expect(late.status).toBe(200);
    expect(late.body.data).toMatchObject({ replayed: true, walkIn: { id: first.body.data.walkIn.id } });
  });

  it("the same key with another station or another car is refused (409 IDEMPOTENCY_KEY_REUSED), and nothing is made", async () => {
    const { owner, station, driver } = await setup();
    const other = await stationOf(owner.id, "Kochi North");
    const otherCar = (
      await driver.agent
        .post("/cars")
        .send({ nickname: "Kona", registrationNumber: `KL-07-WI-${++plate}`, batteryKwh: 39, connectorType: "CCS2" })
        .expect(201)
    ).body.data.car.id as string;
    const k = nextKey();
    await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k }).expect(201);

    for (const body of [
      { stationId: other.id, carId: driver.carId, clientRequestId: k },
      { stationId: station.id, carId: otherCar, clientRequestId: k },
    ]) {
      const res = await ask(driver, body);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    }
    expect(await walkInsOf(driver.account.id)).toBe(1);
  });

  it("the key belongs to one driver: another driver using the same key gets their own walk-in", async () => {
    const { station, driver } = await setup();
    const second = await driverWithCar();
    const k = nextKey();
    const a = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k });
    const b = await ask(second, { stationId: station.id, carId: second.carId, clientRequestId: k });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.data.walkIn.id).not.toBe(a.body.data.walkIn.id);
    expect(b.body.data.replayed).toBe(false);
  });

  it("a malformed key is refused before anything is done", async () => {
    const { station, driver } = await setup();
    for (const bad of ["short", "has spaces in it here!", "x".repeat(65), 12345]) {
      const res = await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: bad });
      expect(res.status).toBe(400);
    }
    expect(await walkInsOf(driver.account.id)).toBe(0);
  });

  it("GET /walk-ins shows the key of a keyed walk-in", async () => {
    const { station, driver } = await setup();
    const k = nextKey();
    await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k }).expect(201);
    const list = (await driver.agent.get("/walk-ins").expect(200)).body.data.walkIns;
    expect(list[0]).toMatchObject({ clientRequestId: k, stationId: station.id, status: "requested" });
  });
});

describe("concurrent requests", () => {
  it("ten at once with the same key and request: exactly one walk-in, one 201, and every answer is that walk-in", async () => {
    const { owner, station, driver } = await setup();
    const k = nextKey();
    const all = await Promise.all(Array.from({ length: 10 }, () => ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k })));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(all.map((r) => r.body.data.walkIn.id)).size).toBe(1);
    expect(all.filter((r) => r.body.data.replayed === false)).toHaveLength(1);
    expect(await walkInsOf(driver.account.id)).toBe(1);
    expect(await ownerNotices(owner.id)).toBe(1);
  });

  it("the same key with different requests at once: one walk-in; the others are refused as a reused key", async () => {
    const { owner, station, driver } = await setup();
    const stations = [station, await stationOf(owner.id, "B"), await stationOf(owner.id, "C"), await stationOf(owner.id, "D")];
    const k = nextKey();
    const all = await Promise.all(stations.map((s) => ask(driver, { stationId: s.id, carId: driver.carId, clientRequestId: k })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of all.filter((x) => x.status !== 201)) expect([r.status, r.body.code]).toEqual([409, "IDEMPOTENCY_KEY_REUSED"]);
    expect(await walkInsOf(driver.account.id)).toBe(1);
  });

  it("different keys at once for the same driver: one walk-in; the rest get ALREADY_ACTIVE (one walk-in in progress per driver)", async () => {
    const { station, driver } = await setup();
    const all = await Promise.all(Array.from({ length: 5 }, () => ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: nextKey() })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of all.filter((x) => x.status !== 201)) expect([r.status, r.body.code]).toEqual([409, "ALREADY_ACTIVE"]);
    expect(await walkInsOf(driver.account.id)).toBe(1);
  });
});

describe("the one-walk-in-in-progress rule, and requests without a key", () => {
  it("a driver with a walk-in in progress is refused with the explicit ALREADY_ACTIVE code, with or without a key", async () => {
    const { station, driver } = await setup();
    await ask(driver, { stationId: station.id, carId: driver.carId }).expect(201);
    for (const body of [
      { stationId: station.id, carId: driver.carId },
      { stationId: station.id, carId: driver.carId, clientRequestId: nextKey() },
    ]) {
      const res = await ask(driver, body);
      expect([res.status, res.body.code, res.body.message]).toEqual([409, "ALREADY_ACTIVE", "You already have a walk-in in progress. Finish or cancel it first."]);
    }
    expect(await walkInsOf(driver.account.id)).toBe(1);
  });

  it("without a key: 201, no `replayed` in the answer, no key stored, and a repeat is refused as before", async () => {
    const { station, driver } = await setup();
    const res = await ask(driver, { stationId: station.id, carId: driver.carId }).expect(201);
    expect("replayed" in res.body.data).toBe(false);
    expect(res.body.data.walkIn.clientRequestId).toBeUndefined();
    const doc = (await WalkIn.findById(res.body.data.walkIn.id).lean())!;
    expect([doc.clientRequestId, doc.requestHash]).toEqual([undefined, undefined]);
    expect((await ask(driver, { stationId: station.id, carId: driver.carId })).status).toBe(409);
  });

  it("an attempt the server refuses (unknown station) makes nothing and does not use up the key", async () => {
    const { station, driver } = await setup();
    const k = nextKey();
    expect((await ask(driver, { stationId: "64b7f0c2a1b2c3d4e5f6a7b8", carId: driver.carId, clientRequestId: k })).status).toBe(404);
    expect(await walkInsOf(driver.account.id)).toBe(0);
    // The key binds only once a walk-in is made; the same key for a real request then works.
    expect((await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k })).status).toBe(201);
  });
});

describe("no money moves when a walk-in is requested", () => {
  it("requests and repeats, keyed or not, leave the wallet and its history untouched", async () => {
    const { station, driver } = await setup();
    await Wallet.findOneAndUpdate({ userId: driver.account.id }, { $set: { balancePaise: 50_000 } }, { upsert: true });
    const k = nextKey();
    await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k }).expect(201);
    await ask(driver, { stationId: station.id, carId: driver.carId, clientRequestId: k }).expect(200);
    expect((await Wallet.findOne({ userId: driver.account.id }))!.balancePaise).toBe(50_000);
    expect(await WalletTransaction.countDocuments({ userId: driver.account.id })).toBe(0);
    const doc = (await WalkIn.findOne({ userId: driver.account.id }).lean())!;
    expect([doc.paymentTransactionId, doc.consumedPaise, doc.chargerIndex, doc.occupiesCharger]).toEqual([undefined, undefined, undefined, false]);
  });
});

describe("the index", () => {
  it("is unique per driver and key, and holds only walk-ins requested with a key", async () => {
    const { rows } = await pool().query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE indexname = 'walk_ins_request_key'");
    expect(rows[0]?.indexdef).toMatch(/^CREATE UNIQUE INDEX .*userId.*clientRequestId.* WHERE .*jsonb_typeof.*'string'/);
  });
});
