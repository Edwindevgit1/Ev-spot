/*
 * The energy an owner enters when a charging session ends, at its boundaries, for a walk-in and for a booking side by side.
 * The rule (Phase 7-cap): a finite figure, not negative, and no more than the car's battery holds, compared as the owner
 * entered it (before it is rounded to 0.01 kWh). A walk-in also needs some energy; a booking may end with none. The booking
 * rows here pin what bookings already did, so the walk-in change could not move them.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_energy_cap_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { WalkIn } = await import("./models/walkIn.model");
const { Booking } = await import("../booking/models/booking.model");

const BATTERY = 40; // kWh
const TARIFF = 1200; // ₹12 per kWh, in paise
const SOC = { socCurrent: 20, socTarget: 80 };

let n = 0;
async function stationFor(ownerId: string) {
  return await Station.create({
    code: `EVS-${8000 + ++n}`,
    ownerId,
    name: `Cap Test Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
}
async function driverWithCar() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-CP-${2000 + ++n}`, batteryKwh: BATTERY, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  return { account, agent, carId: car.body.data.car.id as string };
}

/** A walk-in whose charging has started, and the owner who can finish it. */
async function chargingWalkIn() {
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await stationFor(owner.id);
  const driver = await driverWithCar();
  const asked = await driver.agent.post("/walk-ins").send({ stationId: station.id, carId: driver.carId });
  expect(asked.status).toBe(201);
  const id = asked.body.data.walkIn.id as string;
  await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
  await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
  return { id, ownerAgent: ownerAgent as Agent };
}

/** A booking whose charging has started (ongoing), and the owner who can complete it. */
async function ongoingBooking() {
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await stationFor(owner.id);
  const driver = await driverWithCar();
  const startsAt = new Date();
  startsAt.setUTCDate(startsAt.getUTCDate() + 2);
  startsAt.setUTCHours(4, 30, 0, 0); // 10:00 India time, inside the booking window
  const booked = await driver.agent.post("/bookings").send({ ...SOC, stationId: station.id, carId: driver.carId, startsAt: startsAt.toISOString(), chargerIndex: 0 });
  expect(booked.status).toBe(201);
  const id = booked.body.data.booking.id as string;
  await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
  await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
  return { id, ownerAgent: ownerAgent as Agent };
}

const finishWalkIn = (a: Agent, id: string, consumedKwh: unknown) => a.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh });
const completeBooking = (a: Agent, id: string, consumedKwh: unknown) => a.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh });

/** Figures both flows refuse: over the cap by any amount (even one that rounds down to it), negative, and not a number. */
const REFUSED_BY_BOTH: [string, unknown][] = [
  ["just over the battery (40.01)", 40.01],
  ["over the battery by less than rounding shows (40.004)", 40.004],
  ["a figure far over the battery (41)", 41],
  ["the old walk-in limit (1000)", 1000],
  ["above the request limit (1000.01)", 1000.01],
  ["negative", -1],
  ["a number sent as text", "20"],
  ["no number (null)", null],
];

describe("energy delivered: the battery cap at its boundaries", () => {
  it("walk-in: refuses each of these and stays charging; nothing is saved", async () => {
    const { id, ownerAgent } = await chargingWalkIn();
    for (const [label, value] of REFUSED_BY_BOTH) {
      const res = await finishWalkIn(ownerAgent, id, value);
      expect([label, res.status]).toEqual([label, 400]);
      expect(JSON.stringify(res.body)).toContain("battery"); // the walk-in message, from the service or from the request check
    }
    // Nothing rounds to nothing: 0 and 0.004 are no energy, which a walk-in refuses (a booking may end with none).
    for (const value of [0, 0.004]) expect((await finishWalkIn(ownerAgent, id, value)).status).toBe(400);
    const saved = await WalkIn.findById(id);
    expect(saved?.status).toBe("charging");
    expect(saved?.consumedKwh).toBeUndefined();
    expect(saved?.consumedPaise).toBeUndefined();
  });

  it("booking (unchanged): refuses the same figures and stays ongoing", async () => {
    const { id, ownerAgent } = await ongoingBooking();
    for (const [label, value] of REFUSED_BY_BOTH) {
      const res = await completeBooking(ownerAgent, id, value);
      expect([label, res.status]).toEqual([label, 400]);
    }
    const saved = await Booking.findById(id);
    expect(saved?.status).toBe("ongoing");
    expect(saved?.consumedKwh).toBeUndefined();
  });

  it("walk-in: accepts the smallest energy, 0.01 kWh, and prices it exactly", async () => {
    const { id, ownerAgent } = await chargingWalkIn();
    const res = await finishWalkIn(ownerAgent, id, 0.01);
    expect(res.status).toBe(200);
    expect(res.body.data.walkIn).toMatchObject({ status: "awaiting_payment", payment: { consumedKwh: 0.01, consumedPaise: 12 } });
  });

  it("walk-in: accepts exactly the battery size, 40 kWh, and prices it exactly", async () => {
    const { id, ownerAgent } = await chargingWalkIn();
    const res = await finishWalkIn(ownerAgent, id, BATTERY);
    expect(res.status).toBe(200);
    expect(res.body.data.walkIn).toMatchObject({ status: "awaiting_payment", payment: { consumedKwh: BATTERY, consumedPaise: BATTERY * TARIFF } });
  });

  it("booking (unchanged): accepts 0.01 kWh and exactly the battery size", async () => {
    const small = await ongoingBooking();
    expect((await completeBooking(small.ownerAgent, small.id, 0.01)).status).toBe(200);
    expect(await Booking.findById(small.id)).toMatchObject({ status: "awaiting_payment", consumedKwh: 0.01, energyDuePaise: 12 });

    const full = await ongoingBooking();
    expect((await completeBooking(full.ownerAgent, full.id, BATTERY)).status).toBe(200);
    expect(await Booking.findById(full.id)).toMatchObject({ status: "awaiting_payment", consumedKwh: BATTERY, energyDuePaise: BATTERY * TARIFF });
  });

  it("booking (unchanged): may end with no energy (0, or too little to round to 0.01), and then completes with nothing to pay; a walk-in may not", async () => {
    for (const value of [0, 0.004]) {
      const b = await ongoingBooking();
      expect((await completeBooking(b.ownerAgent, b.id, value)).status).toBe(200);
      expect(await Booking.findById(b.id)).toMatchObject({ status: "completed", consumedPaise: 0 });
    }
  });

  it("walk-in: the cap is the car's battery when the walk-in was asked, even if the car's record changes afterwards", async () => {
    const { id, ownerAgent } = await chargingWalkIn();
    await WalkIn.updateOne({ _id: id }, { $set: { carBatteryKwh: 20 } }); // what the walk-in recorded is what counts
    expect((await finishWalkIn(ownerAgent, id, 20.01)).status).toBe(400);
    expect((await finishWalkIn(ownerAgent, id, 20)).status).toBe(200);
  });
});
