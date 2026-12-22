/*
 * Integration tests for what the charging service asks of this one: which session is on a charger, and finishing it with
 * the energy the charger measured.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { getEnv } from "../../config/env";
import { setupIntegration } from "../../test/integration";

const { app, signedIn } = await setupIntegration("evspot_booking_charging_link_test");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");

const SERVICE = { "x-evspot-service-key": getEnv().INTERNAL_SERVICE_KEY };
const sessionOn = (stationId: string, chargerIndex: number) => request(app).get(`/internal/charging/session?stationId=${stationId}&chargerIndex=${chargerIndex}`).set(SERVICE);
const report = (body: object) => request(app).post("/internal/charging/energy").set(SERVICE).send(body);

async function stationOf(ownerId: string) {
  return await Station.create({
    ownerId,
    code: `EVS-${Math.floor(100000 + Math.random() * 899999)}`,
    name: "Kochi Central",
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [
      { type: "CCS2", powerKw: 60 },
      { type: "Type 2", powerKw: 22 },
    ],
    reviewStatus: "approved",
  });
}

/** An owner, their station, and a driver whose car is charging there as a walk-in on charger 0. */
async function charging() {
  const owner = await signedIn({ role: "owner" });
  const station = await stationOf(owner.account.id);
  const driver = await signedIn();
  const car = await driver.agent.post("/cars").send({ nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" }).expect(201);
  const asked = await driver.agent.post("/walk-ins").send({ stationId: station.id, carId: car.body.data.car.id }).expect(201);
  const id = asked.body.data.walkIn.id as string;
  await owner.agent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
  await owner.agent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 20, socTarget: 80 }).expect(200);
  return { owner, driver, stationId: station.id as string, id };
}

/** A booking in progress on charger 0, as the owner's "start" leaves it. */
async function ongoingBooking(stationId: string, ownerId: string, userId: string) {
  const now = Date.now();
  return await Booking.create({
    userId,
    ownerId,
    stationId,
    stationName: "Kochi Central",
    chargerIndex: 0,
    chargerId: "C1",
    carId: "64b000000000000000000001",
    carLabel: "Nexon EV",
    car: { nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" },
    startsAt: new Date(now - 10 * 60_000),
    endsAt: new Date(now + 50 * 60_000),
    energyKwh: 20,
    amountPaise: 3000,
    bookingFeePaise: 3000,
    energyPaise: 0,
    paymentStatus: "paid",
    paymentMethod: "wallet",
    status: "ongoing",
    holdsSlot: true,
    startedAt: new Date(now - 5 * 60_000),
    tariffPaisePerKwh: 1000,
  });
}

describe("charging link: only for other services", () => {
  it("refuses a caller without the service key, a signed-in driver included", async () => {
    const driver = await signedIn();
    for (const res of [
      await request(app).get("/internal/charging/session?stationId=64b000000000000000000001&chargerIndex=0"),
      await driver.agent.get("/internal/charging/session?stationId=64b000000000000000000001&chargerIndex=0"),
      await request(app).post("/internal/charging/energy").set("x-evspot-service-key", "wrong").send({ kind: "walk_in", id: "64b000000000000000000001", consumedKwh: 1 }),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("SERVICE_KEY_INVALID");
    }
  });

  it("checks what it is given", async () => {
    expect((await sessionOn("nope", 0)).status).toBe(400);
    expect((await report({ kind: "walk_in", id: "64b000000000000000000001", consumedKwh: -1 })).status).toBe(400);
    expect((await report({ kind: "car", id: "64b000000000000000000001", consumedKwh: 1 })).status).toBe(400);
  });
});

describe("charging link: the session on a charger", () => {
  it("is nothing until a session has started there", async () => {
    const { stationId, id, owner } = await charging();
    expect((await sessionOn(stationId, 1)).body.data).toEqual({ session: null });
    expect((await sessionOn(stationId, 0)).body.data.session).toMatchObject({ kind: "walk_in", id, ownerId: owner.account.id, chargerIndex: 0, batteryKwh: 40.5, expectedKwh: 24.3 });
  });

  it("is the booking in progress there", async () => {
    const owner = await signedIn({ role: "owner" });
    const station = await stationOf(owner.account.id);
    const driver = await signedIn();
    const booking = await ongoingBooking(station.id, owner.account.id, driver.account.id);

    const res = await sessionOn(station.id, 0);

    expect(res.body.data.session).toMatchObject({ kind: "booking", id: booking.id, userId: driver.account.id, chargerLabel: "C1", batteryKwh: 40.5, expectedKwh: 20 });
  });
});

describe("charging link: the energy the charger measured", () => {
  it("finishes a walk-in once, at the price the owner's own entry would give", async () => {
    const { stationId, id } = await charging();

    const first = await report({ kind: "walk_in", id, consumedKwh: 12.5 });
    const again = await report({ kind: "walk_in", id, consumedKwh: 12.5 });

    expect(first.body.data).toEqual({ outcome: "recorded", consumedKwh: 12.5 });
    expect(again.body.data).toEqual({ outcome: "already_finished", consumedKwh: 12.5 });
    expect(await WalkIn.findById(id).lean()).toMatchObject({ status: "awaiting_payment", consumedKwh: 12.5, consumedPaise: 12500, occupiesCharger: false });
    expect((await sessionOn(stationId, 0)).body.data.session).toBeNull();
  });

  it("finishes a booking the same way", async () => {
    const owner = await signedIn({ role: "owner" });
    const station = await stationOf(owner.account.id);
    const driver = await signedIn();
    const booking = await ongoingBooking(station.id, owner.account.id, driver.account.id);

    const res = await report({ kind: "booking", id: booking.id, consumedKwh: 7 });

    expect(res.body.data).toEqual({ outcome: "recorded", consumedKwh: 7 });
    expect(await Booking.findById(booking.id).lean()).toMatchObject({ status: "awaiting_payment", consumedKwh: 7, energyDuePaise: 7000 });
  });

  it("keeps what the owner entered first", async () => {
    const { owner, id } = await charging();
    await owner.agent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 9 }).expect(200);

    const res = await report({ kind: "walk_in", id, consumedKwh: 12 });

    expect(res.body.data).toEqual({ outcome: "already_finished", consumedKwh: 9 });
  });

  it("refuses a reading the session cannot take, and leaves it for the owner", async () => {
    const { id } = await charging();

    const tooMuch = await report({ kind: "walk_in", id, consumedKwh: 41 });
    const nothing = await report({ kind: "walk_in", id, consumedKwh: 0 });
    const unknown = await report({ kind: "walk_in", id: "64b000000000000000000001", consumedKwh: 5 });

    for (const res of [tooMuch, nothing, unknown]) {
      expect(res.status).toBe(200);
      expect(res.body.data.outcome).toBe("refused");
      expect(res.body.data.reason).toBeTruthy();
    }
    expect((await WalkIn.findById(id))?.status).toBe("charging");
  });
});
