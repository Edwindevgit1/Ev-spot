/*
 * GET /bookings/slots over HTTP, against a throwaway MongoDB, together with the real POST /bookings: the listed slots are
 * bookable, taken ones disappear, and a stale or simultaneous choice is refused by booking itself.
 */
import mongoose from "mongoose";
import { beforeAll, describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount } = await setupIntegration("evspot_slots_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Car } = await import("../../../../server/src/modules/car/models/car.model.js");
const { Booking } = await import("./models/booking.model");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const DAY = 24 * HOUR;
/** The IST calendar date `days` from today, as YYYY-MM-DD. */
const istDate = (days: number) => new Date(Date.now() + IST + days * DAY).toISOString().slice(0, 10);
/** The UTC instant of an IST hour on an IST date. */
const istHour = (ymd: string, hour: number) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, hour) - IST).toISOString();
};
const TOMORROW = istDate(1);
const SOC = { socCurrent: 20, socTarget: 80 };

let codes = 500;
let ownerId: string;
let stationId: string;
let code: string;

async function driverWithCar(connectorType = "CCS2") {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-SL-${++codes}`, batteryKwh: 40, connectorType });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
const slots = (agent: Agent, carId: string, date = TOMORROW, extra = "", station = stationId) => agent.get(`/bookings/slots?stationId=${station}&carId=${carId}&date=${date}${extra}`);
const starts = (charger: { slots: { startsAt: string }[] }) => charger.slots.map((s) => s.startsAt);
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;

beforeAll(async () => {
  ownerId = (await createAccount({ role: "owner" })).id;
  const s = await Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId,
    name: "Slot Hub",
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [
      { type: "CCS2", powerKw: 60 },
      { type: "Type 2", powerKw: 22 },
      { type: "CCS2", powerKw: 50 },
    ],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  stationId = s.id;
  code = s.code;
});

describe("GET /bookings/slots", () => {
  it("lists every opening-hours slot of a future day, per charger that fits the car, in IST", async () => {
    const d = await driverWithCar();
    const res = await slots(d.agent, d.carId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ stationId, date: TOMORROW, timeZone: "Asia/Kolkata", slotMinutes: 60 });
    const chargers = res.body.data.chargers;
    expect(chargers.map((c: Record<string, unknown>) => [c.chargerIndex, c.chargerId, c.connectorType, c.powerKw, c.current])).toEqual([
      [0, `${code}-C1`, "CCS2", 60, "DC"],
      [2, `${code}-C3`, "CCS2", 50, "DC"],
    ]);
    for (const c of chargers) {
      expect(starts(c)).toEqual(Array.from({ length: 16 }, (_, i) => istHour(TOMORROW, 6 + i)));
      expect(c.slots[0].endsAt).toBe(istHour(TOMORROW, 7));
      expect(c.excluded).toEqual({ past: 0, beyondWindow: 0, booked: 0, driverBusy: 0 });
    }
  });

  it("resolves today and tomorrow on the server's own India-time clock", async () => {
    const d = await driverWithCar();
    const today = await slots(d.agent, d.carId, "today", "&chargerIndex=0");
    const tomorrow = await slots(d.agent, d.carId, "tomorrow", "&chargerIndex=0");
    expect([today.status, today.body.data.date]).toEqual([200, istDate(0)]);
    expect([tomorrow.status, tomorrow.body.data.date]).toEqual([200, TOMORROW]);
  });

  it("is read-only: listing never expires, refunds or notifies, even with stale bookings on the network", async () => {
    const d = await driverWithCar();
    const past = new Date(Date.now() - 3 * HOUR);
    const base = {
      userId: new mongoose.Types.ObjectId(),
      stationId,
      carId: new mongoose.Types.ObjectId(),
      stationName: "x",
      carLabel: "x",
      energyKwh: 1,
      amountPaise: 3000,
      paymentStatus: "paid" as const,
    };
    await Booking.create({ ...base, chargerIndex: 0, startsAt: past, endsAt: new Date(past.getTime() + HOUR), status: "pending", holdsSlot: true });
    const counts = () => Promise.all([Booking.find({}, { status: 1, holdsSlot: 1 }).lean(), WalletTransaction.countDocuments(), Notification.countDocuments()]);
    const before = await counts();
    for (const day of ["today", "tomorrow"]) expect((await slots(d.agent, d.carId, day)).status).toBe(200);
    expect(await counts()).toEqual(before);
  });

  it("today: leaves out the hours that have started, and accounts for every slot", async () => {
    const d = await driverWithCar();
    const [c] = (await slots(d.agent, d.carId, istDate(0), "&chargerIndex=0")).body.data.chargers;
    expect(c.slots.length + c.excluded.past).toBe(16);
    for (const s of c.slots) expect(Date.parse(s.startsAt)).toBeGreaterThan(Date.now());
  });

  it("the last bookable day: nothing beyond 14 days from now", async () => {
    const d = await driverWithCar();
    const [c] = (await slots(d.agent, d.carId, istDate(14), "&chargerIndex=0")).body.data.chargers;
    expect(c.slots.length + c.excluded.beyondWindow + c.excluded.past).toBe(16);
    for (const s of c.slots) expect(Date.parse(s.startsAt)).toBeLessThanOrEqual(Date.now() + 14 * DAY);
  });

  it("a listed slot can be booked, and is then gone for everyone; the same hour is gone for that driver on every charger", async () => {
    const a = await driverWithCar();
    const b = await driverWithCar();
    const ten = istHour(TOMORROW, 10);
    const booked = await a.agent.post("/bookings").send({ stationId, carId: a.carId, startsAt: ten, chargerIndex: 0, ...SOC });
    expect(booked.status).toBe(201);
    expect(booked.body.data.booking.status).toBe("pending");

    const [aC1, aC3] = (await slots(a.agent, a.carId)).body.data.chargers;
    expect(starts(aC1)).not.toContain(ten);
    expect(aC1.excluded.booked).toBe(1);
    expect(starts(aC3)).not.toContain(ten); // the per-driver rule: one car, one place at a time
    expect(aC3.excluded.driverBusy).toBe(1);

    const [bC1, bC3] = (await slots(b.agent, b.carId)).body.data.chargers;
    expect(starts(bC1)).not.toContain(ten);
    expect(starts(bC3)).toContain(ten);
  });

  it("a stale choice: the slot is taken after it was listed, and booking refuses it without charging", async () => {
    const a = await driverWithCar();
    const b = await driverWithCar();
    const eleven = istHour(TOMORROW, 11);
    expect(starts((await slots(b.agent, b.carId, TOMORROW, "&chargerIndex=0")).body.data.chargers[0])).toContain(eleven);

    expect((await a.agent.post("/bookings").send({ stationId, carId: a.carId, startsAt: eleven, chargerIndex: 0, ...SOC })).status).toBe(201);

    const before = await balance(b.agent);
    const late = await b.agent.post("/bookings").send({ stationId, carId: b.carId, startsAt: eleven, chargerIndex: 0, ...SOC });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("SLOT_TAKEN");
    expect(await balance(b.agent)).toBe(before);
    expect(starts((await slots(b.agent, b.carId, TOMORROW, "&chargerIndex=0")).body.data.chargers[0])).not.toContain(eleven);
  });

  it("two drivers booking the same listed slot at the same moment: exactly one gets it, the other is refunded", async () => {
    const a = await driverWithCar();
    const b = await driverWithCar();
    const noon = istHour(TOMORROW, 12);
    for (const d of [a, b]) expect(starts((await slots(d.agent, d.carId, TOMORROW, "&chargerIndex=2")).body.data.chargers[0])).toContain(noon);
    const results = await Promise.all([a, b].map((d) => d.agent.post("/bookings").send({ stationId, carId: d.carId, startsAt: noon, chargerIndex: 2, ...SOC })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const balances = await Promise.all([a, b].map((d) => balance(d.agent)));
    expect(balances.sort()).toEqual([47_000, 50_000]); // ₹500 top-up; only the winner paid the ₹30 fee
  });

  it("a cancelled booking gives its slot back to the list", async () => {
    const a = await driverWithCar();
    const one = istHour(TOMORROW, 13);
    const booked = await a.agent.post("/bookings").send({ stationId, carId: a.carId, startsAt: one, chargerIndex: 0, ...SOC });
    expect(starts((await slots(a.agent, a.carId, TOMORROW, "&chargerIndex=0")).body.data.chargers[0])).not.toContain(one);
    expect((await a.agent.patch(`/bookings/${booked.body.data.booking.id}/cancel`).send({})).status).toBe(200);
    expect(starts((await slots(a.agent, a.carId, TOMORROW, "&chargerIndex=0")).body.data.chargers[0])).toContain(one);
  });

  it("checks the charger, car and station the same way booking does", async () => {
    const d = await driverWithCar();
    const mismatch = await slots(d.agent, d.carId, TOMORROW, "&chargerIndex=1");
    expect([mismatch.status, mismatch.body.message]).toEqual([400, "This charger does not fit your car."]);
    expect((await slots(d.agent, d.carId, TOMORROW, "&chargerIndex=7")).body.message).toBe("Choose a valid charger.");

    const type1 = await driverWithCar("Type 1");
    expect((await slots(type1.agent, type1.carId)).body.message).toBe("This charger does not fit your car.");

    const oldCar = await Car.create({ userId: d.id, nickname: "Old", connectorType: "CCS2" });
    expect((await slots(d.agent, oldCar.id)).body.message).toBe("Add your battery capacity to this car first.");

    const other = await driverWithCar();
    expect((await slots(other.agent, d.carId)).status).toBe(404);

    const pending = await Station.create({
      ownerId,
      code: `EVS-${++codes}`,
      name: "Pending",
      address: "Somewhere, Kochi",
      latitude: 9.9,
      longitude: 76.2,
      connectors: [{ type: "CCS2" }],
      providerType: "station_owner",
      reviewStatus: "pending",
    });
    expect((await slots(d.agent, d.carId, TOMORROW, "", pending.id)).status).toBe(404);
    expect((await slots(d.agent, d.carId, TOMORROW, "", new mongoose.Types.ObjectId().toString())).status).toBe(404);
  });

  it.each([
    ["yesterday", istDate(-1), "Pick a date from today up to 14 days ahead."],
    ["15 days ahead", istDate(15), "Pick a date from today up to 14 days ahead."],
    ["a date that does not exist", "2027-02-30", "Use a date like 2026-12-24, or today or tomorrow."],
  ])("400 for %s", async (_l, date, message) => {
    const d = await driverWithCar();
    const res = await slots(d.agent, d.carId, date);
    expect([res.status, res.body.message]).toEqual([400, message]);
  });

  it("400 for a malformed query", async () => {
    const d = await driverWithCar();
    expect((await d.agent.get(`/bookings/slots?stationId=${stationId}&carId=${d.carId}&date=next-friday`)).status).toBe(400);
    expect((await d.agent.get(`/bookings/slots?stationId=${stationId}&carId=${d.carId}`)).status).toBe(400);
    expect((await slots(d.agent, d.carId, TOMORROW, "&chargerIndex=-1")).status).toBe(400);
  });

  it("is for drivers only", async () => {
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await owner.get(`/bookings/slots?stationId=${stationId}&carId=x&date=${TOMORROW}`)).status).toBe(403);
  });
});
