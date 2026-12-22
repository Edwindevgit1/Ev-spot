/*
 * Rule: a driver can hold only one active booking per hour, whichever station or charger it is at.
 * A car cannot charge in two places at once, so the second request is refused and nothing is charged.
 * Written test-first (TDD): these tests were failing before the rule was implemented.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_driver_overlap_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");

const SOC = { socCurrent: 20, socTarget: 80 };

/** 10:00 IST, `days` days from today (04:30 UTC). Inside the booking window and opening hours. */
function slotAt10IstInDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(4, 30, 0, 0);
  return d.toISOString();
}

let stationNo = 500;
/** A station with two CCS2 chargers, and a driver with a car and ₹1000. */
async function world() {
  const { account: owner } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${String(++stationNo).padStart(6, "0")}`,
    ownerId: owner.id,
    name: "Overlap Test Hub",
    address: "Overlap Road, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [
      { type: "CCS2", powerKw: 50 },
      { type: "CCS2", powerKw: 50 },
    ],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-OV-${String(stationNo).padStart(4, "0")}`, batteryKwh: 40, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  return { stationId: station.id as string, stationCode: station.code, driver: account, agent, carId: car.body.data.car.id as string };
}

const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;
const book = (agent: Agent, stationId: string, carId: string, startsAt: string, chargerIndex: number) => agent.post("/bookings").send({ ...SOC, stationId, carId, startsAt, chargerIndex });

describe("one active booking per driver per hour", () => {
  it("refuses a second booking for the same hour on another charger, and charges nothing for it", async () => {
    const { stationId, agent, carId } = await world();
    const startsAt = slotAt10IstInDays(2);
    await book(agent, stationId, carId, startsAt, 0).expect(201);
    const before = await balance(agent);

    const second = await book(agent, stationId, carId, startsAt, 1);

    expect(second.status).toBe(409);
    expect(second.body.code).toBe("DRIVER_ALREADY_BOOKED");
    expect(await balance(agent)).toBe(before);
  });

  it("refuses the same hour at a different station too, because the car is in one place", async () => {
    const first = await world();
    const { stationId: otherStation } = await (async () => {
      const { account: owner } = await signedIn({ role: "owner" });
      const s = await Station.create({
        code: "EVS-99999901",
        ownerId: owner.id,
        name: "Second Hub",
        address: "Second Road, Kochi",
        latitude: 9.99,
        longitude: 76.3,
        connectors: [{ type: "CCS2", powerKw: 50 }],
        providerType: "station_owner",
        reviewStatus: "approved",
      });
      return { stationId: s.id as string };
    })();
    const startsAt = slotAt10IstInDays(3);
    await book(first.agent, first.stationId, first.carId, startsAt, 0).expect(201);

    const res = await book(first.agent, otherStation, first.carId, startsAt, 0);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("DRIVER_ALREADY_BOOKED");
  });

  it("allows a different hour for the same driver", async () => {
    const { stationId, agent, carId } = await world();
    await book(agent, stationId, carId, slotAt10IstInDays(4), 0).expect(201);
    const eleven = new Date(slotAt10IstInDays(4));
    eleven.setUTCHours(5, 30);
    await book(agent, stationId, carId, eleven.toISOString(), 1).expect(201);
  });

  it("frees the hour when the booking is cancelled, so the driver can book it again", async () => {
    const { stationId, agent, carId } = await world();
    const startsAt = slotAt10IstInDays(5);
    const first = await book(agent, stationId, carId, startsAt, 0).expect(201);
    await agent.patch(`/bookings/${first.body.data.booking.id}/cancel`).expect(200);

    await book(agent, stationId, carId, startsAt, 1).expect(201);
  });

  it("lets only one of two simultaneous requests from the same driver through", async () => {
    const { stationId, agent, carId } = await world();
    const startsAt = slotAt10IstInDays(6);

    const results = await Promise.all([book(agent, stationId, carId, startsAt, 0), book(agent, stationId, carId, startsAt, 1)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const bookingsAtThatHour = await Booking.countDocuments({ stationId, startsAt: new Date(startsAt), holdsSlot: true });
    expect(bookingsAtThatHour).toBe(1);
  });
});
