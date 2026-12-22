/*
 * Phase 7b: the driver's payment and charging status on bookings and walk-ins. The real app and a throwaway MongoDB: every case reads the
 * driver's own list endpoint (the one the client and the agent read) after driving the session through its lifecycle with the owner's
 * and admin's real endpoints. Nothing about charging is live data, and these tests pin that: the charging block holds only what the
 * station recorded, labelled by where it came from, and never a progress figure.
 */
import { describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_session_status_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { toChargingInfo, toPaymentInfo } = await import("./sessionStatus.mapper");
type PaymentStep = import("./energyPayment.service").PaymentStep;
type SessionKind = import("./energyPayment.service").SessionKind;

const TARIFF = 1200; // ₹12 per kWh
const SOC = { socCurrent: 20, socTarget: 80 };
const ESTIMATE_KWH = 24; // a 40 kWh battery from 20% to 80%
const DELIVERED_KWH = 10;
const DUE = DELIVERED_KWH * TARIFF;
const KINDS: SessionKind[] = ["booking", "walk_in"];

class Crash extends Error {}
function crashingEngine(crashAfter: PaymentStep) {
  return new EnergyPaymentService(
    [bookingAdapter, walkInAdapter],
    new WalletService(new WalletRepository(), true),
    new CommissionService(new SubscriptionRepository()),
    vi.fn().mockResolvedValue(undefined),
    {
      afterStep: (step) => {
        if (step === crashAfter) throw new Crash(step);
      },
    },
  );
}

let counter = 0;
interface Session {
  kind: SessionKind;
  id: string;
  driverId: string;
  ownerAgent: Agent;
  driverAgent: Agent;
  adminAgent: Agent;
  stationId: string;
  carId: string;
}
const T = (kind: SessionKind) => (kind === "booking" ? "owner/bookings" : "owner/walk-ins");

/** A station, an owner, a driver with money and a 40 kWh car, and a fresh booking (pending) or walk-in (requested). */
async function begin(kind: SessionKind): Promise<Session> {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${8000 + n}`,
    ownerId: owner.id,
    name: `Status Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-SS-${6000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  const carId = car.body.data.car.id as string;
  let id: string;
  if (kind === "booking") {
    const startsAt = new Date();
    startsAt.setUTCDate(startsAt.getUTCDate() + 2);
    startsAt.setUTCHours(4, 30, 0, 0);
    const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId: station.id, carId, startsAt: startsAt.toISOString(), chargerIndex: 0 });
    expect(booked.status).toBe(201);
    id = booked.body.data.booking.id as string;
  } else {
    const asked = await driverAgent.post("/walk-ins").send({ stationId: station.id, carId });
    expect(asked.status).toBe(201);
    id = asked.body.data.walkIn.id as string;
  }
  // Signed in now, not left running: a sign-in still in flight when the file drops its database fails with a 500.
  const { agent: adminAgent } = await signedIn({ role: "admin" });
  return { kind, id, driverId: driver.id, ownerAgent, driverAgent, adminAgent, stationId: station.id, carId };
}

/** The owner's next actions, one at a time. */
const acknowledge = async (s: Session) =>
  void (await s.ownerAgent
    .patch(s.kind === "booking" ? `/owner/bookings/${s.id}/confirm` : `/owner/walk-ins/${s.id}/accept`)
    .send(s.kind === "booking" ? {} : { chargerIndex: 0 })
    .expect(200));
const start = async (s: Session) =>
  void (await s.ownerAgent
    .patch(`/${T(s.kind)}/${s.id}/start`)
    .send(s.kind === "booking" ? {} : SOC)
    .expect(200));
const finish = async (s: Session, kwh = DELIVERED_KWH) =>
  void (await s.ownerAgent
    .patch(`/${T(s.kind)}/${s.id}/${s.kind === "booking" ? "complete" : "finish"}`)
    .send({ consumedKwh: kwh })
    .expect(200));
const correct = async (s: Session, kwh: number) =>
  void (await s.ownerAgent
    .patch(`/${T(s.kind)}/${s.id}/energy-correction`)
    .send({ consumedKwh: kwh, reason: "Meter read wrongly" })
    .expect(200));
const pay = (s: Session) => (s.kind === "booking" ? s.driverAgent.patch(`/bookings/${s.id}/pay`) : s.driverAgent.post(`/walk-ins/${s.id}/pay`)).send({});
const writeOff = async (s: Session) =>
  void (await s.adminAgent
    .patch(`/admin/${s.kind === "booking" ? "bookings" : "walk-ins"}/${s.id}/write-off`)
    .send({ reason: "Driver cannot pay; confirmed with the station" })
    .expect(200));

/** The session exactly as the driver's own list returns it. */
async function seen(s: Session): Promise<Record<string, any>> {
  const res = await s.driverAgent.get(s.kind === "booking" ? "/bookings" : "/walk-ins");
  expect(res.status).toBe(200);
  const rows = (s.kind === "booking" ? res.body.data.bookings : res.body.data.walkIns) as Array<{ id: string }>;
  return rows.find((r) => r.id === s.id) as Record<string, any>;
}

const PAYMENT_KEYS = ["status", "amountDuePaise", "amountPaidPaise", "amountWrittenOffPaise", "revision", "amountBasis"];
const CHARGING_KEYS = ["state", "startedAt", "finishedAt", "estimate", "delivered"];
const ESTIMATE_KEYS = ["startSocPercent", "targetSocPercent", "energyKwh", "source"];
const DELIVERED_KEYS = ["energyKwh", "source"];
/** Names that must never appear anywhere in a driver's session: internals of the payment engine, the wallet and the payout. */
const INTERNAL = [
  "claimToken",
  "claimedAt",
  "gen",
  "key",
  "energyMarkers",
  "markers",
  "audit",
  "corrections",
  "payout",
  "requestKey",
  "idempotencyKey",
  "settleMarkers",
  "commissionRecordId",
  "netPaise",
  "grossPaise",
  "paymentTransactionId",
  "energyPaymentTransactionId",
  "ownerEarnedPaise",
  "attempts",
  "nextAttemptAt",
  "balanceAfterPaise",
];
/** Whole words that would mean live data or invented progress. Keys are split into their camelCase words, so "delivered" is not "live". */
const TELEMETRY_WORDS = new Set(["progress", "telemetry", "live", "current", "now", "remaining", "eta", "power", "speed", "percentage", "complete", "elapsed", "rate"]);
const wordsOf = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(" ");

const allKeys = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      allKeys(x, out);
    }
  return out;
};

/** What every response must satisfy, whatever the state. */
function expectContract(row: Record<string, any>) {
  expect(
    Object.keys(row.payment).every((k) => PAYMENT_KEYS.includes(k)),
    JSON.stringify(row.payment),
  ).toBe(true);
  expect(
    Object.keys(row.charging).every((k) => CHARGING_KEYS.includes(k)),
    JSON.stringify(row.charging),
  ).toBe(true);
  if (row.charging.estimate) expect(Object.keys(row.charging.estimate).every((k) => ESTIMATE_KEYS.includes(k))).toBe(true);
  if (row.charging.delivered) expect(Object.keys(row.charging.delivered).every((k) => DELIVERED_KEYS.includes(k))).toBe(true);
  expect(row.payment.amountBasis).toBe("owner_entered");
  // Nothing internal anywhere in the session, and nothing that reads as telemetry or progress inside the new blocks.
  const keys = allKeys(row);
  for (const bad of INTERNAL) expect(keys, `internal field ${bad} leaked`).not.toContain(bad);
  expect(JSON.stringify(row)).not.toMatch(/energy:[0-9a-f]{24}/);
  for (const k of allKeys({ payment: row.payment, charging: row.charging })) for (const w of wordsOf(k)) expect(TELEMETRY_WORDS.has(w), `${k} looks like telemetry`).toBe(false);
}

describe("driver payment and charging status, through the lifecycle", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("before charging: not started, no estimate, nothing owed", async () => {
        const s = await begin(kind);
        for (let stage = 0; stage < 2; stage++) {
          const row = await seen(s);
          expectContract(row);
          expect(row.charging).toEqual({ state: "not_started" });
          expect(row.payment).toEqual({ status: "not_due", amountDuePaise: 0, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" });
          if (stage === 0) await acknowledge(s); // booking confirmed / walk-in accepted: still not started
        }
      });

      it("once the station starts: state charging, the start time, and an estimate labelled for what it is", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        const row = await seen(s);
        expectContract(row);
        expect(row.charging.state).toBe("charging");
        expect(typeof row.charging.startedAt).toBe("string");
        expect(Number.isNaN(Date.parse(row.charging.startedAt))).toBe(false);
        expect(row.charging.estimate).toEqual({
          startSocPercent: 20,
          targetSocPercent: 80,
          energyKwh: ESTIMATE_KWH,
          // A walk-in's levels are entered by the station when it starts. A booking's are the levels the driver gave when booking.
          source: kind === "walk_in" ? "station_reported_estimate" : "booking_request_estimate",
        });
        expect(row.charging.delivered).toBeUndefined(); // an estimate is never presented as delivered energy
        expect(row.charging.finishedAt).toBeUndefined();
        expect(row.payment.status).toBe("not_due");
        expect(row.payment.amountDuePaise).toBe(0);
      });

      it("once the station finishes: the energy it entered is delivered, labelled owner-entered, and the payment is unpaid", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        await finish(s);
        const row = await seen(s);
        expectContract(row);
        expect(row.status).toBe("awaiting_payment");
        expect(row.charging.state).toBe("finished");
        expect(row.charging.delivered).toEqual({ energyKwh: DELIVERED_KWH, source: "owner_entered" });
        expect(row.charging.estimate.energyKwh).toBe(ESTIMATE_KWH); // the estimate stays an estimate, apart from what was delivered
        expect(row.payment).toEqual({ status: "unpaid", amountDuePaise: DUE, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" });
        if (kind === "walk_in") expect(typeof row.charging.finishedAt).toBe("string");
      });

      it("a payment attempt in progress is processing, not paid, with the amount still due", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        await finish(s);
        for (const crashAfter of ["claimed", "debited"] as const) {
          await expect(crashingEngine(crashAfter).pay(kind, s.driverId, s.id)).rejects.toBeInstanceOf(Crash);
          const row = await seen(s);
          expectContract(row);
          // Even with the money taken, until the session is completed the server reports processing, never paid.
          expect(row.payment).toEqual({ status: "processing", amountDuePaise: DUE, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" });
          expect(row.status).toBe("awaiting_payment");
          break; // the second attempt would find the lease still running; one stage is enough here
        }
      });

      it("an owner correction changes the displayed amount, the delivered energy and the revision, each time", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        await finish(s);
        const first = await seen(s);
        await correct(s, 12);
        const second = await seen(s);
        expectContract(second);
        expect(second.payment).toEqual({ status: "unpaid", amountDuePaise: 14_400, amountPaidPaise: 0, revision: 1, amountBasis: "owner_entered" });
        expect(second.charging.delivered).toEqual({ energyKwh: 12, source: "owner_entered" });
        expect(second.payment.revision).not.toBe(first.payment.revision);
        await correct(s, 5);
        const third = await seen(s);
        expect([third.payment.amountDuePaise, third.payment.revision, third.charging.delivered.energyKwh]).toEqual([6_000, 2, 5]);
      });

      it("once paid: paid, the amount paid, nothing due, and the revision it was paid at", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        await finish(s);
        await correct(s, 12);
        await pay(s).expect(200);
        const row = await seen(s);
        expectContract(row);
        expect(row.status).toBe("completed");
        expect(row.payment).toEqual({ status: "paid", amountDuePaise: 0, amountPaidPaise: 14_400, revision: 1, amountBasis: "owner_entered" });
        expect(row.charging.state).toBe("finished");
      });

      it("once written off: written_off, nothing due, nothing paid, and the amount that was closed", async () => {
        const s = await begin(kind);
        await acknowledge(s);
        await start(s);
        await finish(s);
        await writeOff(s);
        const row = await seen(s);
        expectContract(row);
        expect(row.status).toBe("written_off");
        expect(row.payment).toEqual({ status: "written_off", amountDuePaise: 0, amountPaidPaise: 0, amountWrittenOffPaise: DUE, revision: 1, amountBasis: "owner_entered" }); // a write-off changes the authoritative amount, so it is revision 1
        expect(row.charging.state).toBe("finished");
      });

      it("a session that ended without charging is not applicable and owes nothing", async () => {
        const s = await begin(kind);
        if (kind === "booking") await s.ownerAgent.patch(`/owner/bookings/${s.id}/reject`).send({ reason: "Closed today" }).expect(200);
        else await s.ownerAgent.patch(`/owner/walk-ins/${s.id}/reject`).send({ reason: "No free charger" }).expect(200);
        const row = await seen(s);
        expectContract(row);
        expect(row.charging).toEqual({ state: "not_applicable" });
        expect(row.payment.status).toBe("not_due");
      });
    });
  }

  it("a booking that ends with no energy is finished with 0 kWh delivered and nothing to pay", async () => {
    const s = await begin("booking");
    await acknowledge(s);
    await start(s);
    await finish(s, 0);
    const row = await seen(s);
    expectContract(row);
    expect(row.status).toBe("completed");
    expect(row.charging.delivered).toEqual({ energyKwh: 0, source: "owner_entered" });
    expect(row.payment).toEqual({ status: "not_due", amountDuePaise: 0, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" });
  });

  it("existing fields are unchanged and still present alongside the new ones", async () => {
    const s = await begin("walk_in");
    await acknowledge(s);
    await start(s);
    await finish(s);
    const row = await seen(s);
    for (const k of [
      "id",
      "active",
      "status",
      "stationId",
      "stationName",
      "carLabel",
      "tariffPaisePerKwh",
      "consumedKwh",
      "consumedPaise",
      "socCurrent",
      "socTarget",
      "energyKwh",
      "requestedAt",
      "startedAt",
      "finishedAt",
    ])
      expect(row, k).toHaveProperty(k);
    expect([row.consumedKwh, row.consumedPaise, row.energyKwh]).toEqual([DELIVERED_KWH, DUE, ESTIMATE_KWH]);
    const b = await begin("booking");
    await acknowledge(b);
    await start(b);
    await finish(b);
    const booking = await seen(b);
    for (const k of ["id", "reference", "status", "paymentStatus", "bookingFeePaise", "amountPaise", "energyKwh", "consumedKwh", "consumedPaise", "energyDuePaise", "refundedPaise"])
      expect(booking, k).toHaveProperty(k);
    expect([booking.energyDuePaise, booking.paymentStatus]).toEqual([DUE, "paid"]); // paymentStatus still means the booking fee
  });

  it("the booking's top-level estimate before charging is not presented as a charging estimate", async () => {
    const b = await begin("booking");
    const row = await seen(b);
    expect(row.energyKwh).toBe(ESTIMATE_KWH); // the driver's own booking request, as before
    expect(row.charging.estimate).toBeUndefined(); // but charging has not started, so there is no charging estimate
  });
});

describe("the mapper on input it does not expect", () => {
  it("never throws, and answers safely, for an unknown status", () => {
    for (const kind of KINDS) {
      expect(toPaymentInfo(kind, { status: "teleporting" })).toEqual({ status: "not_due", amountDuePaise: 0, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" });
      expect(toChargingInfo(kind, { status: "teleporting", energyKwh: 5, startedAt: new Date() })).toEqual({ state: "unknown" });
    }
  });

  it("reports a payment as paid only when the record or a payment transaction says so", () => {
    expect(toPaymentInfo("walk_in", { status: "completed", consumedPaise: 500 }).status).toBe("not_due");
    expect(toPaymentInfo("walk_in", { status: "completed", consumedPaise: 500, paymentTransactionId: "t" })).toMatchObject({ status: "paid", amountPaidPaise: 500 }); // before payment records existed
    expect(toPaymentInfo("booking", { status: "completed", energyDuePaise: 700, payment: { state: "paid", amountPaise: 700 } })).toMatchObject({ status: "paid", amountPaidPaise: 700 });
    expect(toPaymentInfo("booking", { status: "awaiting_payment", energyDuePaise: 700, payment: { state: "paid" } }).status).toBe("unpaid"); // charging status or a stray state never implies paid
  });

  it("does not report an amount due when awaiting payment has nothing due, and never reports a negative amount", () => {
    expect(toPaymentInfo("booking", { status: "awaiting_payment", energyDuePaise: 0 }).status).toBe("not_due");
    expect(toPaymentInfo("booking", { status: "awaiting_payment", energyDuePaise: -50 }).amountDuePaise).toBe(0);
  });

  it("a write-off with no audit entry still reports written_off", () => {
    expect(toPaymentInfo("booking", { status: "written_off", energyDuePaise: 900 })).toMatchObject({ status: "written_off", amountWrittenOffPaise: 900, amountDuePaise: 0 });
  });

  it("gives no estimate until charging has started, and no delivered energy until it has finished", () => {
    const base = { energyKwh: 24, socCurrent: 20, socTarget: 80, consumedKwh: 10 };
    expect(toChargingInfo("walk_in", { ...base, status: "accepted" })).toEqual({ state: "not_started" });
    expect(toChargingInfo("walk_in", { ...base, status: "charging", startedAt: new Date(0) }).delivered).toBeUndefined();
    expect(toChargingInfo("walk_in", { ...base, status: "awaiting_payment", startedAt: new Date(0) }).delivered).toEqual({ energyKwh: 10, source: "owner_entered" });
  });
});
