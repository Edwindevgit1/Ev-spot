/*
 * GET /map/stations/availability over HTTP, against a throwaway MongoDB: which stations a driver may use, and what EV
 * Spot records about each charger right now. Never presented as physical availability.
 */
import mongoose from "mongoose";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";
import type { BookingStatus } from "../booking/models/booking.model";

const { app, signedIn, createAccount } = await setupIntegration("evspot_availability_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Car } = await import("../../../../server/src/modules/car/models/car.model.js");
const { User } = await import("../../../../server/src/modules/auth/models/user/user.model.js");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");

const HOUR = 3_600_000;
let codes = 100;
let driver: Agent;
let otherDriver: Agent;
let carId: string;
let ownerId: string;

const station = (overrides: Record<string, unknown> = {}) =>
  Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId,
    name: `Hub ${codes}`,
    address: "MG Road, Kochi",
    latitude: 9.97,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2", powerKw: 22 }, { type: "CCS2", powerKw: 50 }, { type: "CCS2" }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1500,
    ...overrides,
  });

const booking = (stationId: mongoose.Types.ObjectId, chargerIndex: number, status: BookingStatus, startsAt: Date, holdsSlot = true) =>
  Booking.create({
    userId: new mongoose.Types.ObjectId(),
    stationId,
    carId: new mongoose.Types.ObjectId(),
    stationName: "x",
    carLabel: "x",
    chargerIndex,
    startsAt,
    endsAt: new Date(startsAt.getTime() + HOUR),
    energyKwh: 10,
    amountPaise: 3000,
    paymentStatus: "paid",
    status,
    holdsSlot,
  });

const availability = (agent: Agent, ids: string[], query = "") => agent.get(`/map/stations/availability?ids=${ids.join(",")}${query}`);

beforeAll(async () => {
  ownerId = (await createAccount({ role: "owner" })).id;
  ({ agent: driver } = await signedIn());
  ({ agent: otherDriver } = await signedIn());
  const car = await driver.post("/cars").send({ nickname: "Nexon", registrationNumber: "KL-07-AV-0001", batteryKwh: 40, connectorType: "CCS2" });
  carId = car.body.data.car.id;
});

describe("GET /map/stations/availability", () => {
  it("reports each charger's recorded occupancy separately from the owner's hand-set status, and never as verified", async () => {
    const s = await station({ status: "busy" });
    const now = Date.now();
    const thisHour = new Date(Math.floor(now / HOUR) * HOUR);
    await WalkIn.create({
      userId: new mongoose.Types.ObjectId(),
      ownerId,
      stationId: s._id,
      stationName: s.name,
      carId: new mongoose.Types.ObjectId(),
      carLabel: "x",
      carBatteryKwh: 40,
      carConnectorType: "CCS2",
      chargerIndex: 0,
      tariffPaisePerKwh: 1500,
      active: true,
      occupiesCharger: true,
      status: "charging",
      requestedAt: new Date(),
    });
    await booking(s._id, 1, "ongoing", new Date(now - 2 * HOUR));
    await booking(s._id, 2, "confirmed", thisHour);
    // Not holding anything now: a later slot, and a session already completed this hour.
    await booking(s._id, 3, "confirmed", new Date(thisHour.getTime() + 2 * HOUR));
    await booking(s._id, 3, "completed", new Date(thisHour.getTime() - HOUR));

    const res = await availability(driver, [s.id], `&carId=${carId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.physicalAvailability).toBe("not_verified");
    expect(res.body.data.notice).toMatch(/no live charger telemetry/);
    const [st] = res.body.data.stations;
    expect(st).toMatchObject({ stationId: s.id, stationCode: s.code, name: s.name, tariffPaisePerKwh: 1500, ownerReportedStatus: "busy" });
    expect(st.chargers.map((c: Record<string, unknown>) => [c.chargerId, c.connectorType, c.powerKw, c.current, c.compatibleWithCar, c.recordedOccupancy, c.occupancyReason])).toEqual([
      [`${s.code}-C1`, "CCS2", 60, "DC", true, "in_use", "walk_in_session"],
      [`${s.code}-C2`, "Type 2", 22, "AC", false, "in_use", "booking_in_progress"],
      [`${s.code}-C3`, "CCS2", 50, "DC", true, "reserved", "booking_slot_now"],
      [`${s.code}-C4`, "CCS2", undefined, "DC", true, "free", undefined],
    ]);
    expect(st.summary).toEqual({ chargers: 4, recordedFree: 1, compatible: 3, recordedFreeCompatible: 1 });
  });

  it("does not count a pending booking whose slot has begun (the owner can no longer confirm it), and leaves it untouched", async () => {
    const s = await station();
    const b = await booking(s._id, 0, "pending", new Date(Math.floor(Date.now() / HOUR) * HOUR));
    const res = await availability(driver, [s.id]);
    expect(res.body.data.stations[0].chargers[0].recordedOccupancy).toBe("free");
    expect((await Booking.findById(b._id))!.status).toBe("pending"); // closing it is the booking module's job, not this read's
  });

  it("has no side effects anywhere: stale bookings elsewhere are not expired, refunded or notified", async () => {
    const elsewhere = await station();
    const past = new Date(Date.now() - 3 * HOUR);
    const stalePending = await booking(elsewhere._id, 0, "pending", past);
    const staleCancel = await booking(elsewhere._id, 1, "confirmed", past);
    await Booking.updateOne({ _id: staleCancel._id }, { $set: { "cancellationRequest.reason": "Car broke down", "cancellationRequest.requestedAt": new Date(past.getTime() - HOUR) } });
    const s = await station();
    const counts = () => Promise.all([Booking.find({}, { status: 1, holdsSlot: 1, cancellationRequest: 1 }).lean(), WalletTransaction.countDocuments(), Notification.countDocuments()]);
    const before = await counts();

    for (let i = 0; i < 3; i++) expect((await availability(driver, [s.id, elsewhere.id], `&carId=${carId}`)).status).toBe(200);

    expect(await counts()).toEqual(before);
    expect((await Booking.findById(stalePending._id))!.status).toBe("pending");
    expect((await Booking.findById(staleCancel._id))!.cancellationRequest?.decision).toBeUndefined();
  });

  it("reports the owner's status as it is, even when EV Spot records every charger as free", async () => {
    const s = await station({ status: "offline" });
    const st = (await availability(driver, [s.id])).body.data.stations[0];
    expect(st.ownerReportedStatus).toBe("offline");
    expect(st.summary).toEqual({ chargers: 4, recordedFree: 4 });
  });

  it("leaves out stations a driver cannot use, without saying why", async () => {
    const ok = await station();
    const pending = await station({ reviewStatus: "pending" });
    const rejected = await station({ reviewStatus: "rejected" });
    const blocked = await station({ blocked: true });
    const suspended = await station({ status: "suspended" });
    const unsubscribed = await station({ ownerId: (await createAccount({ role: "owner", subscribed: false })).id });
    const blockedOwnerId = (await createAccount({ role: "owner" })).id;
    const ofBlockedOwner = await station({ ownerId: blockedOwnerId });
    await User.updateOne({ _id: blockedOwnerId }, { $set: { blocked: true } });
    const missing = new mongoose.Types.ObjectId().toString();

    const ids = [ok, pending, rejected, blocked, suspended, unsubscribed, ofBlockedOwner].map((s) => s.id as string).concat(missing);
    const res = await availability(driver, ids);
    expect(res.status).toBe(200);
    expect(res.body.data.stations.map((s: { stationId: string }) => s.stationId)).toEqual([ok.id]);
    expect(res.body.data.unavailableStationIds).toEqual(ids.slice(1));
  });

  it("keeps the order asked for and drops duplicates", async () => {
    const a = await station();
    const b = await station();
    const res = await availability(driver, [b.id, a.id, b.id.toUpperCase()]);
    expect(res.body.data.stations.map((s: { stationId: string }) => s.stationId)).toEqual([b.id, a.id]);
  });

  it("404 for a car that is not the driver's own", async () => {
    const s = await station();
    const res = await availability(otherDriver, [s.id], `&carId=${carId}`);
    expect(res.status).toBe(404);
  });

  it.each([
    ["no ids", "/map/stations/availability"],
    ["an empty list", "/map/stations/availability?ids="],
    ["an id that is not one", "/map/stations/availability?ids=abc"],
    ["more than 20", `/map/stations/availability?ids=${Array.from({ length: 21 }, () => new mongoose.Types.ObjectId().toString()).join(",")}`],
    ["a bad car id", `/map/stations/availability?ids=${new mongoose.Types.ObjectId().toString()}&carId=nope`],
  ])("400 for %s", async (_l, url) => {
    const res = await driver.get(url);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
  });

  it("is for signed-in drivers only", async () => {
    const s = await station();
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await availability(owner, [s.id])).status).toBe(403);
    expect((await request(app).get(`/map/stations/availability?ids=${s.id}`)).status).toBe(401);
  });

  it("changes nothing: the same answer twice, no writes to stations, cars or bookings", async () => {
    const s = await station();
    const before = await Promise.all([Station.countDocuments(), Car.countDocuments(), Booking.countDocuments()]);
    const first = (await availability(driver, [s.id], `&carId=${carId}`)).body.data.stations;
    const second = (await availability(driver, [s.id], `&carId=${carId}`)).body.data.stations;
    expect(second).toEqual(first);
    expect(await Promise.all([Station.countDocuments(), Car.countDocuments(), Booking.countDocuments()])).toEqual(before);
  });
});
