/*
 * Integration tests for rescheduling a booking (once, at least 2 hours ahead, to a free slot), and for booked slots coming
 * before walk-ins.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./utils/integration";

const { signedIn } = await setupIntegration("evspot_reschedule_test");
const { Booking } = await import("./utils/booking-models");
const { Station } = await import("../../station-service/test/utils/station-models");
const { Wallet } = await import("../../wallet-service/test/utils/wallet-models");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
/** The ISO time of an IST hour, `daysAhead` days from today. */
const slot = (daysAhead: number, hour: number) => {
  const ist = new Date(Date.now() + IST);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, hour) - IST).toISOString();
};
const car = { nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" };

async function setup() {
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    ownerId: owner.id,
    code: `EVS-${Math.floor(100000 + Math.random() * 899999)}`,
    name: "Kochi Central",
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
  });
  return { ownerAgent, station };
}

async function driver() {
  const d = await signedIn();
  await Wallet.findOneAndUpdate({ userId: d.account.id }, { $set: { balancePaise: 100000 } }, { upsert: true });
  const carId = (await d.agent.post("/cars").send(car).expect(201)).body.data.car.id as string;
  return { ...d, carId };
}

const book = async (d: Awaited<ReturnType<typeof driver>>, stationId: string, startsAt: string) =>
  (await d.agent.post("/bookings").send({ stationId, carId: d.carId, startsAt, chargerIndex: 0 }).expect(201)).body.data.booking.id as string;

describe("rescheduling a booking", () => {
  it("moves it once to a free slot, shows the owner, and frees the old slot", async () => {
    const { ownerAgent, station } = await setup();
    const [a, b] = [await driver(), await driver()];
    const id = await book(a, station.id, slot(1, 10));
    await book(b, station.id, slot(1, 12));

    const taken = await a.agent.patch(`/bookings/${id}/reschedule`).send({ startsAt: slot(1, 12) });
    expect([taken.status, taken.body.code]).toEqual([409, "SLOT_TAKEN"]);

    const moved = await a.agent.patch(`/bookings/${id}/reschedule`).send({ startsAt: slot(1, 14) });
    expect(moved.status).toBe(200);
    expect(moved.body.data.booking).toMatchObject({ status: "pending", startsAt: slot(1, 14), rescheduledFrom: slot(1, 10) });

    const seen = await ownerAgent.get(`/owner/bookings/${id}`).expect(200);
    expect(seen.body.data.booking).toMatchObject({ rescheduledFrom: slot(1, 10) });

    expect((await a.agent.patch(`/bookings/${id}/reschedule`).send({ startsAt: slot(1, 16) })).status).toBe(409);
    await book(await driver(), station.id, slot(1, 10));
  });

  it("is refused less than 2 hours before the slot, and for another driver", async () => {
    const { station } = await setup();
    const a = await driver();
    const id = await book(a, station.id, slot(1, 10));
    expect((await (await driver()).agent.patch(`/bookings/${id}/reschedule`).send({ startsAt: slot(1, 14) })).status).toBe(404);

    const soon = new Date(Date.now() + 1.5 * HOUR);
    await Booking.updateOne({ _id: id }, { startsAt: soon, endsAt: new Date(soon.getTime() + HOUR) });
    const res = await a.agent.patch(`/bookings/${id}/reschedule`).send({ startsAt: slot(1, 14) });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/2 hours before/);
  });
});

describe("cancelling a booking", () => {
  it.each([
    { name: "2 hours or more before: refunded", hours: 3, refunded: 3000 },
    { name: "less than 2 hours before: no refund, and the station keeps the fee", hours: 1.5, refunded: 0 },
  ])("$name", async ({ hours, refunded }) => {
    const { station } = await setup();
    const a = await driver();
    const id = await book(a, station.id, slot(1, 10));
    const startsAt = new Date(Date.now() + hours * HOUR);
    await Booking.updateOne({ _id: id }, { startsAt, endsAt: new Date(startsAt.getTime() + HOUR) });

    const res = await a.agent.patch(`/bookings/${id}/cancel`).send({}).expect(200);

    expect(res.body.data.booking).toMatchObject({ status: "cancelled", refundedPaise: refunded });
    expect((await Wallet.findOne({ userId: a.account.id }))?.balancePaise).toBe(100000 - 3000 + refunded);
    expect((await Wallet.findOne({ userId: station.ownerId.toString() }))?.balancePaise ?? 0).toBe(3000 - refunded);
  });
});

describe("cancelling once the station has confirmed, or the slot is running", () => {
  it("is the station's decision once confirmed", async () => {
    const { ownerAgent, station } = await setup();
    const a = await driver();
    const id = await book(a, station.id, slot(1, 10));
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);

    const res = await a.agent.patch(`/bookings/${id}/cancel`).send({});

    expect(res.status).toBe(409);
    expect((await Booking.findById(id))?.status).toBe("confirmed");
  });

  it("stays open to the driver for an unconfirmed slot booked while running", async () => {
    const { station } = await setup();
    const a = await driver();
    const id = await book(a, station.id, slot(1, 10));
    const startsAt = new Date(Date.now() - 10 * 60_000);
    await Booking.updateOne({ _id: id }, { startsAt, endsAt: new Date(startsAt.getTime() + HOUR), bookedLate: true });

    const res = await a.agent.patch(`/bookings/${id}/cancel`).send({}).expect(200);

    expect(res.body.data.booking).toMatchObject({ status: "cancelled", refundedPaise: 0 });
  });
});

describe("walk-ins give way to booked slots", () => {
  const ask = async (stationId: string) => {
    const d = await driver();
    const res = await d.agent.post("/walk-ins").send({ stationId, carId: d.carId }).expect(201);
    return { ...d, walkInId: res.body.data.walkIn.id as string };
  };
  const bookedIn = async (stationId: string, minutes: number) => {
    const id = await book(await driver(), stationId, slot(1, 10));
    const startsAt = new Date(Date.now() + minutes * 60_000);
    await Booking.updateOne({ _id: id }, { startsAt, endsAt: new Date(startsAt.getTime() + HOUR) });
    return startsAt;
  };

  it("gives no charger when a booked slot is running or less than 30 minutes away", async () => {
    for (const minutes of [-10, 20]) {
      const { ownerAgent, station } = await setup();
      await bookedIn(station.id, minutes);
      const w = await ask(station.id);
      expect((await ownerAgent.patch(`/owner/walk-ins/${w.walkInId}/accept`).send({ chargerIndex: 0 })).status).toBe(409);
    }
  });

  it("gives one with time to spare, and says when to stop", async () => {
    const { ownerAgent, station } = await setup();
    const startsAt = await bookedIn(station.id, 90);
    const w = await ask(station.id);

    const res = await ownerAgent.patch(`/owner/walk-ins/${w.walkInId}/accept`).send({ chargerIndex: 0 });

    expect(res.status).toBe(200);
    expect(res.body.data.walkIn.stopBy).toBe(startsAt.toISOString());
    expect((await w.agent.get("/walk-ins").expect(200)).body.data.walkIns[0].stopBy).toBe(startsAt.toISOString());
  });
});
