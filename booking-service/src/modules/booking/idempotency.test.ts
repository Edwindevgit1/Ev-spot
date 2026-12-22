/*
 * POST /bookings contract, including the optional clientRequestId (idempotency key), over HTTP against a throwaway MongoDB.
 * This is the contract the agent service relies on: a replay returns the original booking and never takes the ₹30 fee
 * twice, a key reused with different details is refused, and requests without a key behave exactly as before.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount, env } = await setupIntegration("evspot_idempotency_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
/** The UTC instant of an IST hour, `days` days from today. */
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const SOC = { socCurrent: 20, socTarget: 80 };
const KEY = (n: string) => `idem-test-key-${n}-0000000000`;

let codes = 700;
let ownerId: string;
let stationId: string;

async function driver(topupRupees = 500) {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-ID-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  if (topupRupees > 0) await agent.post("/wallet/topup").send({ amountRupees: topupRupees }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
const body = (carId: string, startsAt: string, extra: Record<string, unknown> = {}) => ({ ...SOC, stationId, carId, startsAt, chargerIndex: 0, ...extra });
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;
const bookingsOf = (userId: string) => Booking.countDocuments({ userId });
const bookingDebits = (userId: string) => WalletTransaction.countDocuments({ userId, type: "booking", direction: "debit" });
const ownerNotices = () => Notification.countDocuments({ userId: ownerId, title: /booking/i });

beforeAll(async () => {
  ownerId = (await createAccount({ role: "owner" })).id;
  const s = await Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId,
    name: "Idempotency Hub",
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [
      { type: "CCS2", powerKw: 60 },
      { type: "CCS2", powerKw: 30 },
    ],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  stationId = s.id;
});

describe("POST /bookings without a clientRequestId (unchanged behaviour)", () => {
  it("creates a pending booking, takes the ₹30 fee once, and reports no idempotency fields", async () => {
    const d = await driver();
    const res = await d.agent.post("/bookings").send(body(d.carId, istHour(2, 9)));
    expect(res.status).toBe(201);
    expect(res.body.data.replayed).toBeUndefined();
    expect(res.body.data.booking).toMatchObject({ status: "pending", bookingFeePaise: FEE, amountPaise: FEE, paymentStatus: "paid" });
    expect(res.body.data.booking.clientRequestId).toBeUndefined();
    expect(await balance(d.agent)).toBe(50_000 - FEE);
  });

  it("refuses a second identical request as a conflict, with no second fee (the existing slot indexes)", async () => {
    const d = await driver();
    const at = istHour(2, 10);
    await d.agent.post("/bookings").send(body(d.carId, at)).expect(201);
    const again = await d.agent.post("/bookings").send(body(d.carId, at));
    expect(again.status).toBe(409);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await bookingsOf(d.id)).toBe(1);
  });

  it("rejects a malformed clientRequestId", async () => {
    const d = await driver();
    for (const bad of ["short", "has spaces in it 0000000000", "x".repeat(65), 1234567890123456]) {
      const res = await d.agent.post("/bookings").send(body(d.carId, istHour(2, 11), { clientRequestId: bad }));
      expect(res.status, String(bad)).toBe(400);
    }
    expect(await bookingsOf(d.id)).toBe(0);
  });
});

describe("GET /bookings shows the driver their own request key", () => {
  it("lists the key on the driver's keyed booking (so a client that lost the answer can find it), none on an unkeyed one, and nothing to another driver", async () => {
    const d = await driver();
    await d.agent
      .post("/bookings")
      .send(body(d.carId, istHour(4, 10), { clientRequestId: KEY("listed") }))
      .expect(201);
    await d.agent
      .post("/bookings")
      .send(body(d.carId, istHour(4, 11)))
      .expect(201);
    const list = (await d.agent.get("/bookings").expect(200)).body.data.bookings as { clientRequestId?: string; startsAt: string }[];
    expect(list.filter((b) => b.clientRequestId === KEY("listed"))).toHaveLength(1);
    expect(list.filter((b) => b.clientRequestId === undefined)).toHaveLength(1);
    const other = await driver();
    expect(JSON.stringify((await other.agent.get("/bookings").expect(200)).body)).not.toContain(KEY("listed"));
  });
});

describe("POST /bookings with a clientRequestId", () => {
  it("creates the booking once (201, replayed false), takes the fee, and stores the key", async () => {
    const d = await driver();
    const res = await d.agent.post("/bookings").send(body(d.carId, istHour(3, 9), { clientRequestId: KEY("create") }));
    expect(res.status).toBe(201);
    expect(res.body.data.replayed).toBe(false);
    expect(res.body.data.booking).toMatchObject({ status: "pending", bookingFeePaise: FEE, amountPaise: FEE, clientRequestId: KEY("create") });
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    const row = await Booking.findOne({ userId: d.id });
    expect(row?.clientRequestId).toBe(KEY("create"));
    expect(row?.holdsSlot).toBe(true);
  });

  it("replays the original booking (200, replayed true) with no second fee, booking, wallet debit or owner notice", async () => {
    const d = await driver();
    const send = () => d.agent.post("/bookings").send(body(d.carId, istHour(3, 10), { clientRequestId: KEY("replay") }));
    const first = await send();
    const noticesAfterFirst = await ownerNotices();
    const second = await send();
    const third = await send();
    expect(first.status).toBe(201);
    for (const r of [second, third]) {
      expect(r.status).toBe(200);
      expect(r.body.data.replayed).toBe(true);
      expect(r.body.data.booking.id).toBe(first.body.data.booking.id);
      expect(r.body.data.booking.reference).toBe(first.body.data.booking.reference);
    }
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await bookingsOf(d.id)).toBe(1);
    expect(await bookingDebits(d.id)).toBe(1);
    expect(await ownerNotices()).toBe(noticesAfterFirst);
  });

  it("replays with the booking as it is now (cancelled stays cancelled; the replay never re-creates it or charges again)", async () => {
    const d = await driver();
    const send = () => d.agent.post("/bookings").send(body(d.carId, istHour(4, 9), { clientRequestId: KEY("cancelled") }));
    const first = await send();
    await d.agent.patch(`/bookings/${first.body.data.booking.id}/cancel`).send({}).expect(200);
    const balanceAfterCancel = await balance(d.agent);
    const replay = await send();
    expect(replay.status).toBe(200);
    expect(replay.body.data.booking).toMatchObject({ id: first.body.data.booking.id, status: "cancelled" });
    expect(await balance(d.agent)).toBe(balanceAfterCancel);
    expect(await bookingsOf(d.id)).toBe(1);
  });

  it("still answers a replay after the slot has begun (the key is checked before any clock rule)", async () => {
    const d = await driver();
    const req = body(d.carId, istHour(3, 12), { clientRequestId: KEY("past") });
    const first = await d.agent.post("/bookings").send(req);
    await Booking.updateOne({ _id: first.body.data.booking.id }, { startsAt: new Date(Date.now() - 2 * HOUR), endsAt: new Date(Date.now() - HOUR) });
    const replay = await d.agent.post("/bookings").send(req);
    expect(replay.status).toBe(200);
    expect(replay.body.data.booking.id).toBe(first.body.data.booking.id);
  });

  it("refuses the same key with different details (time, battery levels, charger, car, station) and changes nothing", async () => {
    const d = await driver();
    const at = istHour(3, 13);
    await d.agent
      .post("/bookings")
      .send(body(d.carId, at, { clientRequestId: KEY("mismatch") }))
      .expect(201);
    const afterFirst = await balance(d.agent);
    const other = await driver();
    const variants: Record<string, Record<string, unknown>> = {
      startsAt: { startsAt: istHour(3, 14) },
      socCurrent: { socCurrent: 30 },
      socTarget: { socTarget: 90 },
      chargerIndex: { chargerIndex: 1 },
      noCharger: { chargerIndex: undefined },
      carId: { carId: other.carId },
    };
    for (const [name, change] of Object.entries(variants)) {
      const res = await d.agent.post("/bookings").send({ ...body(d.carId, at, { clientRequestId: KEY("mismatch") }), ...change });
      expect(res.status, name).toBe(409);
      expect(res.body.code, name).toBe("IDEMPOTENCY_KEY_REUSED");
    }
    expect(await balance(d.agent)).toBe(afterFirst);
    expect(await bookingsOf(d.id)).toBe(1);
  });

  it("scopes the key to the driver: another driver using the same key makes their own booking and never sees the first", async () => {
    const a = await driver();
    const b = await driver();
    const at = istHour(3, 15);
    const ra = await a.agent.post("/bookings").send(body(a.carId, at, { clientRequestId: KEY("shared") }));
    const rb = await b.agent.post("/bookings").send({ ...body(b.carId, at, { clientRequestId: KEY("shared") }), chargerIndex: 1 });
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    expect(rb.body.data.booking.id).not.toBe(ra.body.data.booking.id);
    // B's key, reused with a different request, is B's problem only; A's booking is untouched.
    const clash = await b.agent.post("/bookings").send(body(b.carId, at, { clientRequestId: KEY("shared") }));
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await bookingsOf(a.id)).toBe(1);
    expect(await bookingsOf(b.id)).toBe(1);
  });

  it("makes exactly one booking and one fee when the same request arrives many times at once", async () => {
    const d = await driver();
    const req = body(d.carId, istHour(5, 9), { clientRequestId: KEY("race") });
    const first = await Promise.all(Array.from({ length: 8 }, () => d.agent.post("/bookings").send(req)));
    expect(first.filter((r) => r.status === 201)).toHaveLength(1);
    // The others replay the booking (200), or, if the winner is still running after the ~1.5 s wait (a loaded machine), get
    // the documented retryable 409 REQUEST_IN_PROGRESS. Nothing else; and a retry of those replays the same booking.
    for (const r of first.filter((x) => x.status !== 201)) {
      expect([200, 409]).toContain(r.status);
      if (r.status === 409) expect(r.body.code).toBe("REQUEST_IN_PROGRESS");
    }
    const retried = await Promise.all(first.map((r) => (r.status === 409 ? d.agent.post("/bookings").send(req) : Promise.resolve(r))));
    expect(retried.filter((r) => r.status === 201)).toHaveLength(1);
    expect(retried.filter((r) => r.status === 200)).toHaveLength(7);
    const results = retried;
    expect(new Set(results.map((r) => r.body.data.booking.id)).size).toBe(1);
    expect(await bookingsOf(d.id)).toBe(1);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
  });

  it("refuses with INSUFFICIENT_BALANCE and creates nothing; the same key works once the wallet is topped up", async () => {
    const d = await driver(0);
    const req = body(d.carId, istHour(3, 16), { clientRequestId: KEY("broke") });
    const refused = await d.agent.post("/bookings").send(req);
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe("INSUFFICIENT_BALANCE");
    expect(await bookingsOf(d.id)).toBe(0);
    expect(await balance(d.agent)).toBe(0);
    await d.agent.post("/wallet/topup").send({ amountRupees: 100 }).expect(200);
    const ok = await d.agent.post("/bookings").send(req);
    expect(ok.status).toBe(201);
    expect(await balance(d.agent)).toBe(10_000 - FEE);
  });

  it("refuses a taken slot with SLOT_TAKEN, takes no fee, and does not use up the key", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 17);
    await taker.agent.post("/bookings").send(body(taker.carId, at)).expect(201);
    const req = body(d.carId, at, { clientRequestId: KEY("taken") });
    const refused = await d.agent.post("/bookings").send(req);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("SLOT_TAKEN");
    expect(await balance(d.agent)).toBe(50_000);
    expect(await bookingsOf(d.id)).toBe(0);
    // Nothing was stored under the key, so it is free for a request that can succeed.
    const other = await d.agent.post("/bookings").send({ ...req, chargerIndex: 1 });
    expect(other.status).toBe(201);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
  });

  it("refuses a driver who already holds that hour with DRIVER_ALREADY_BOOKED, with no fee taken", async () => {
    const d = await driver();
    const at = istHour(3, 18);
    await d.agent
      .post("/bookings")
      .send(body(d.carId, at, { clientRequestId: KEY("hour-1") }))
      .expect(201);
    const second = await d.agent.post("/bookings").send({ ...body(d.carId, at, { clientRequestId: KEY("hour-2") }), chargerIndex: 1 });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("DRIVER_ALREADY_BOOKED");
    expect(await balance(d.agent)).toBe(50_000 - FEE);
  });

  it("works the same for calls from the agent service (agent key header), and a wrong key is refused", async () => {
    const d = await driver();
    const req = body(d.carId, istHour(3, 19), { clientRequestId: KEY("agent") });
    const first = await d.agent.post("/bookings").set("x-evspot-agent-key", env.agentServiceKey!).send(req);
    const replay = await d.agent.post("/bookings").set("x-evspot-agent-key", env.agentServiceKey!).send(req);
    expect([first.status, replay.status, replay.body.data.replayed]).toEqual([201, 200, true]);
    expect(replay.body.data.booking.id).toBe(first.body.data.booking.id);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    const wrong = await d.agent.post("/bookings").set("x-evspot-agent-key", "w".repeat(40)).send(req);
    expect(wrong.status).toBe(401);
  });

  it("keeps the booking pending until the owner confirms it (the replay does not change that)", async () => {
    const d = await driver();
    const req = body(d.carId, istHour(3, 20), { clientRequestId: KEY("pending") });
    const first = await d.agent.post("/bookings").send(req);
    const replay = await d.agent.post("/bookings").send(req);
    expect([first.body.data.booking.status, replay.body.data.booking.status]).toEqual(["pending", "pending"]);
    expect((await Booking.findOne({ userId: d.id }))?.confirmedAt).toBeUndefined();
  });
});

describe("the unique index", () => {
  it("is enforced by the database: two rows with one driver and one key cannot exist, but rows without a key can", async () => {
    const d = await driver();
    const first = await d.agent.post("/bookings").send(body(d.carId, istHour(6, 9), { clientRequestId: KEY("index") }));
    const row = (await Booking.findById(first.body.data.booking.id).lean())!;
    const { _id: _drop, ...copy } = row;
    await expect(Booking.collection.insertOne({ ...copy, startsAt: new Date(Date.now() + 9 * 24 * HOUR), endsAt: new Date(Date.now() + 9 * 24 * HOUR + HOUR), chargerIndex: 1 })).rejects.toMatchObject(
      { code: 11000 },
    );
    const { clientRequestId: _k, requestHash: _h, ...unkeyed } = copy;
    await expect(
      Booking.collection.insertOne({ ...unkeyed, startsAt: new Date(Date.now() + 10 * 24 * HOUR), endsAt: new Date(Date.now() + 10 * 24 * HOUR + HOUR), chargerIndex: 1 }),
    ).resolves.toBeTruthy();
  });
});
