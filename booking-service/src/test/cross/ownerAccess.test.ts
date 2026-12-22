/*
 * Integration tests for what a station owner may do without a live subscription. Their stations leave the map and cannot
 * be booked, they cannot accept bookings or start sessions, and payouts are restricted. Ending a paid month switches it on
 * at once, even before the status sync runs, because the check reads the expiry date too.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration, subscribeOwner, type Agent } from "../integration";

const { signedIn } = await setupIntegration("evspot_owner_access_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { OwnerSubscription } = await import("../../../../server/src/modules/subscription/models/subscription.model.js");

const SOC = { socCurrent: 20, socTarget: 80 };
const BOX = "bbox=75,8,77,11";
const STATION_NAME = "Lake Side Charge";

/** 10:00 in India (04:30 UTC), `days` days from today: inside the booking window and opening hours. */
function slotAt10IstInDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(4, 30, 0, 0);
  return d.toISOString();
}

let stationCodes = 8000;
async function world() {
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${++stationCodes}`,
    ownerId: owner.id,
    name: STATION_NAME,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  const { agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-OA-${stationCodes}`, batteryKwh: 40, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  return { ownerId: owner.id, ownerAgent, driverAgent, stationId: station.id as string, carId: car.body.data.car.id as string };
}

/** Ends the owner's paid month in the past without touching the status, the way time passing would. */
async function letPaidMonthLapse(ownerId: string) {
  await OwnerSubscription.updateMany({ ownerId, status: "active" }, { $set: { expiryDate: new Date(Date.now() - 60_000) } });
}

const visibleOnMap = async (driver: Agent) => {
  const r = await driver.get(`/map/stations?${BOX}`);
  expect(r.status).toBe(200);
  return (r.body.data as { name: string }[]).some((s) => s.name === STATION_NAME);
};

describe("station owner access without a live subscription", () => {
  let w: Awaited<ReturnType<typeof world>>;
  let pending1 = "";
  let pending2 = "";

  it("a subscribed owner's station is on the map, bookable, and the owner can accept bookings", async () => {
    w = await world();
    expect(await visibleOnMap(w.driverAgent)).toBe(true);

    const access = (await w.ownerAgent.get("/owner/subscription/current")).body.data.access;
    expect(access).toEqual({ receiveBookings: true, startSessions: true, receivePayouts: true, showOnMap: true });

    const book = (days: number) => w.driverAgent.post("/bookings").send({ ...SOC, stationId: w.stationId, carId: w.carId, startsAt: slotAt10IstInDays(days), chargerIndex: 0 });
    const first = await book(2);
    expect(first.status).toBe(201);
    pending1 = first.body.data.booking.id as string;
    const second = await book(3);
    expect(second.status).toBe(201);
    pending2 = second.body.data.booking.id as string;

    const confirmed = await w.ownerAgent.patch(`/owner/bookings/${pending1}/confirm`);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.booking.status).toBe("confirmed");
  });

  it("with the paid month ended, the station leaves the map, cannot be quoted or booked, and the owner is restricted", async () => {
    await letPaidMonthLapse(w.ownerId);

    expect(await visibleOnMap(w.driverAgent)).toBe(false);
    expect((await w.driverAgent.get(`/bookings/quote?stationId=${w.stationId}&carId=${w.carId}&socCurrent=20&socTarget=80`)).status).toBe(404);
    const booked = await w.driverAgent.post("/bookings").send({ ...SOC, stationId: w.stationId, carId: w.carId, startsAt: slotAt10IstInDays(5), chargerIndex: 0 });
    expect(booked.status).toBe(404);

    const current = (await w.ownerAgent.get("/owner/subscription/current")).body.data;
    expect(current.active).toBeNull();
    expect(current.access).toEqual({ receiveBookings: false, startSessions: false, receivePayouts: false, showOnMap: false });
  });

  it("the restricted owner cannot accept a pending booking or start a confirmed one, but can still reject a pending booking with a refund", async () => {
    const accept = await w.ownerAgent.patch(`/owner/bookings/${pending2}/confirm`);
    expect(accept.status).toBe(403);
    expect(accept.body.code).toBe("SUBSCRIPTION_REQUIRED");

    const start = await w.ownerAgent.patch(`/owner/bookings/${pending1}/start`);
    expect(start.status).toBe(403);
    expect(start.body.code).toBe("SUBSCRIPTION_REQUIRED");

    const rejected = await w.ownerAgent.patch(`/owner/bookings/${pending2}/reject`).send({ reason: "Charger under repair" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.booking.status).toBe("rejected");
  });

  it("a new live subscription brings the station back on the map and restores the owner's access", async () => {
    await subscribeOwner(w.ownerId);

    expect(await visibleOnMap(w.driverAgent)).toBe(true);
    const access = (await w.ownerAgent.get("/owner/subscription/current")).body.data.access;
    expect(access.receiveBookings).toBe(true);
    expect(access.startSessions).toBe(true);
    expect(access.receivePayouts).toBe(true);
    expect(access.showOnMap).toBe(true);
  });
});
