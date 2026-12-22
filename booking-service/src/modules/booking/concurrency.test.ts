/*
 * Integration tests for duplicate and simultaneous requests in the charging and payment flow. A double tap, a retry or
 * two tabs must never charge a driver twice, pay an owner twice, or give one charger slot to two drivers.
 * The real app over HTTP (Supertest) against a throwaway MongoDB.
 * The step-by-step flow (including repeated, one-after-another requests) is in booking.test.ts.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_booking_concurrency_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");

const TARIFF = 1200; // ₹12 per kWh
const FEE = 3000; // ₹30 booking fee
const SOC = { socCurrent: 20, socTarget: 80 };

/** 10:00 in India (04:30 UTC), `days` days from today: always inside the booking window and opening hours. */
function slotAt10IstInDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(4, 30, 0, 0);
  return d.toISOString();
}

let stationCodes = 7000;
/** An approved owner with one approved CCS2 station, and a driver with a car and ₹1000 in their wallet. */
async function world() {
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${++stationCodes}`,
    ownerId: owner.id,
    name: "Race Track Hub",
    address: "Race Course Road, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const driver = await newDriver();
  return { owner, ownerAgent, stationId: station.id as string, ...driver };
}

async function newDriver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RC-${1000 + stationCodes}`, batteryKwh: 40, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  return { driver: account, driverAgent: agent, carId: car.body.data.car.id as string };
}

const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;
const statuses = (responses: { status: number }[]) => responses.map((r) => r.status).sort();

describe("simultaneous requests in the charging flow", () => {
  it("gives one charger slot to exactly one of two drivers booking at the same moment, and refunds the other", async () => {
    const { stationId, driverAgent: first, carId: firstCar } = await world();
    const { driverAgent: second, carId: secondCar } = await newDriver();
    const startsAt = slotAt10IstInDays(2);

    const results = await Promise.all([
      first.post("/bookings").send({ ...SOC, stationId, carId: firstCar, startsAt, chargerIndex: 0 }),
      second.post("/bookings").send({ ...SOC, stationId, carId: secondCar, startsAt, chargerIndex: 0 }),
    ]);

    expect(statuses(results)).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body.code).toBe("SLOT_TAKEN");
    expect(await Booking.countDocuments({ stationId, holdsSlot: true })).toBe(1);
    // The loser paid the fee and got it straight back; the winner paid it once.
    expect((await balance(first)) + (await balance(second))).toBe(2 * 100_000 - FEE);
  });

  it("completes a charging session once when the owner submits twice at the same time", async () => {
    const { stationId, ownerAgent, driverAgent, carId } = await world();
    const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId, carId, startsAt: slotAt10IstInDays(1), chargerIndex: 0 });
    expect(booked.status).toBe(201);
    const id = booked.body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);

    const results = await Promise.all([ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 20 }), ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 25 })]);

    expect(statuses(results)).toEqual([200, 409]);
    const saved = await Booking.findById(id);
    expect(saved?.status).toBe("awaiting_payment");
    // Whichever request won, the amount due matches the energy it recorded.
    expect(saved?.energyDuePaise).toBe(Math.round((saved?.consumedKwh ?? 0) * TARIFF));
  });

  it("takes the energy payment once when the driver pays twice at the same time, and pays the owner once", async () => {
    const { stationId, owner, ownerAgent, driver, driverAgent, carId } = await world();
    const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId, carId, startsAt: slotAt10IstInDays(3), chargerIndex: 0 });
    const id = booked.body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 18.5 }).expect(200);
    const due = Math.round(18.5 * TARIFF); // ₹222

    const results = await Promise.all([driverAgent.patch(`/bookings/${id}/pay`), driverAgent.patch(`/bookings/${id}/pay`), driverAgent.patch(`/bookings/${id}/pay`)]);

    expect(statuses(results)).toEqual([200, 409, 409]);
    expect((await Booking.findById(id))?.status).toBe("completed");
    // ₹1000 − ₹30 fee − ₹222 energy, whatever happened to the losing requests' money in between.
    expect(await balance(driverAgent)).toBe(100_000 - FEE - due);
    const debits = await WalletTransaction.find({ userId: driver.id, bookingId: id, direction: "debit" });
    const credits = await WalletTransaction.find({ userId: driver.id, bookingId: id, direction: "credit" });
    expect(debits.reduce((s, t) => s + t.amountPaise, 0) - credits.reduce((s, t) => s + t.amountPaise, 0)).toBe(FEE + due);
    // The owner is paid the fee plus the energy exactly once.
    const earnings = await WalletTransaction.find({ userId: owner.id, bookingId: id, type: "earning" });
    expect(earnings).toHaveLength(1);
    expect(earnings[0]?.amountPaise).toBe(FEE + due);
    expect((await ownerAgent.get("/owner/wallet")).body.data.balancePaise).toBe(FEE + due);
  });

  it("refuses energy above the car's battery, and payment before the owner has finished", async () => {
    const { stationId, ownerAgent, driverAgent, carId } = await world();
    const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId, carId, startsAt: slotAt10IstInDays(4), chargerIndex: 0 });
    const id = booked.body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);

    expect((await driverAgent.patch(`/bookings/${id}/pay`)).status).toBe(409);
    expect((await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 40.01 })).status).toBe(400);
    expect((await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: -1 })).status).toBe(400);
    expect((await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: "20" })).status).toBe(400);
    expect((await Booking.findById(id))?.status).toBe("ongoing");
  });
});
