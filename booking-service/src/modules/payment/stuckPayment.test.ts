/*
 * Phase 7e: stuck payments. The owner's energy correction, the admin's write-off, and the driver's amount confirmation, for
 * bookings and walk-ins, against a throwaway MongoDB and the real app. HTTP is used for authorization and the API contract; the
 * services are driven directly where a test needs a crash (`afterStep` throws after a chosen write) or a race (Promise.allSettled
 * over the same session). The invariant behind every race test: the driver is never charged an amount they were not shown and
 * confirmed, and a session is either paid, or written off, never both.
 */
import type { IStationSource } from "../../interfaces/core/sources";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { setupIntegration, type Agent } from "../../test/integration";
import { overlapping } from "../../test/overlapping";

const { app, signedIn } = await setupIntegration("evspot_stuck_payment_test");
const mongoose = (await import("mongoose")).default;
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { StationRepository } = await import("../../../../server/src/modules/station/repositories/station.repository.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");
const { OwnerSubscription, CommissionTransaction } = await import("../../../../server/src/modules/subscription/models/subscription.model.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService, PAYOUT_STEPS } = await import("./energyPayment.service");
const { StuckPaymentService } = await import("./stuckPayment.service");
const { revisionFilter } = await import("./paymentRevision");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { PAYMENT_LEASE_MS, energyKey } = await import("./energyPayment.constants");
type PaymentStep = import("./energyPayment.service").PaymentStep;
type SessionKind = import("./energyPayment.service").SessionKind;

const TARIFF = 1200; // ₹12 per kWh
const FEE = 3000; // ₹30 booking fee
const KWH = 10;
const DUE = KWH * TARIFF; // ₹120
const SOC = { socCurrent: 20, socTarget: 80 };
const KINDS: SessionKind[] = ["booking", "walk_in"];
const LATER = PAYMENT_LEASE_MS + 60_000;
const OWNER_REASON = "Meter read wrongly";
const ADMIN_REASON = "Driver cannot pay; confirmed with the station";

class Crash extends Error {}

const walletService = () => new WalletService(new WalletRepository(), true);
function makeEngine(options: { crashAfter?: PaymentStep; later?: number } = {}) {
  const notify = vi.fn().mockResolvedValue(undefined);
  const engine = new EnergyPaymentService([bookingAdapter, walkInAdapter], walletService(), new CommissionService(new SubscriptionRepository()), notify, {
    ...(options.crashAfter
      ? {
          afterStep: (step: PaymentStep) => {
            if (step === options.crashAfter) throw new Crash(step);
          },
        }
      : {}),
    ...(options.later ? { now: () => new Date(Date.now() + options.later!) } : {}),
  });
  return { engine, notify };
}
function makeStuck(o: { engine?: InstanceType<typeof EnergyPaymentService>; crashAfter?: "correction_written" | "write_off_written" } = {}) {
  const notify = vi.fn().mockResolvedValue(undefined);
  const stuck = new StuckPaymentService([bookingAdapter, walkInAdapter], new StationRepository() as unknown as IStationSource, o.engine ?? makeEngine().engine, notify, {
    ...(o.crashAfter
      ? {
          afterStep: (step) => {
            if (step === o.crashAfter) throw new Crash(step);
          },
        }
      : {}),
  });
  return { stuck, notify };
}

let counter = 0;
const balance = async (userId: string): Promise<number> => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;
const commissionOn = (gross: number, percent?: number) => (percent ? Math.min(gross, Math.round((gross * percent) / 100)) : 0);
const putOnCommission = (ownerId: string, percent: number) =>
  OwnerSubscription.updateOne(
    { ownerId },
    {
      $set: { planType: "commission", pricing: { planVersion: 1, commissionPercent: percent }, paymentStatus: "not_required", renewalStatus: "not_applicable" },
      $unset: { expiryDate: "", startDate: "" },
    },
  );

interface World {
  kind: SessionKind;
  id: string;
  stationId: string;
  carId: string;
  ownerId: string;
  driverId: string;
  driverBefore: number;
  ownerBefore: number;
  ownerAgent: Agent;
  driverAgent: Agent;
}

/** A finished session awaiting the driver's payment: a booking (₹30 fee taken, energy due) or a walk-in (energy due). */
async function awaiting(kind: SessionKind): Promise<World> {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${7000 + n}`,
    ownerId: owner.id,
    name: `Stuck Pay Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-SP-${5000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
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
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: KWH }).expect(200);
  } else {
    const asked = await driverAgent.post("/walk-ins").send({ stationId: station.id, carId });
    expect(asked.status).toBe(201);
    id = asked.body.data.walkIn.id as string;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: KWH }).expect(200);
  }
  return { kind, id, stationId: station.id, carId, ownerId: owner.id, driverId: driver.id, driverBefore: await balance(driver.id), ownerBefore: await balance(owner.id), ownerAgent, driverAgent };
}

/** Another station owner, and an admin (not a super admin), signed in. */
const outsider = async () => (await signedIn({ role: "owner" })).agent;
const adminAgent = async () => (await signedIn({ role: "admin" })).agent;

const model = (kind: SessionKind) => (kind === "booking" ? Booking : WalkIn);
const sessionOf = async (w: World) => (await (model(w.kind) as typeof Booking).findById(w.id).lean())!;
const auditOf = async (w: World) => (((await sessionOf(w)) as { payment?: { audit?: Array<Record<string, unknown>> } }).payment?.audit ?? []) as Array<Record<string, unknown>>;
const dueNow = async (w: World) => {
  const s = (await sessionOf(w)) as { energyDuePaise?: number; consumedPaise?: number };
  return w.kind === "booking" ? s.energyDuePaise : s.consumedPaise;
};
const correctUrl = (w: World) => (w.kind === "booking" ? `/owner/bookings/${w.id}/energy-correction` : `/owner/walk-ins/${w.id}/energy-correction`);
const writeOffUrl = (kind: SessionKind, id: string) => (kind === "booking" ? `/admin/bookings/${id}/write-off` : `/admin/walk-ins/${id}/write-off`);
const correct = (agent: Agent, w: World, body: Record<string, unknown>) => agent.patch(correctUrl(w)).send(body);
const writeOff = (agent: Agent, w: World, body: Record<string, unknown> = { reason: ADMIN_REASON }) => agent.patch(writeOffUrl(w.kind, w.id)).send(body);
const pay = (agent: Agent, w: World, body?: Record<string, unknown>) => (w.kind === "booking" ? agent.patch(`/bookings/${w.id}/pay`) : agent.post(`/walk-ins/${w.id}/pay`)).send(body ?? {});
/** The session as the driver's own list shows it. */
const driverSees = async (w: World) => {
  const res = await w.driverAgent.get(w.kind === "booking" ? "/bookings" : "/walk-ins");
  expect(res.status).toBe(200);
  const rows = (w.kind === "booking" ? res.body.data.bookings : res.body.data.walkIns) as Array<{ id: string }>;
  return rows.find((r) => r.id === w.id) as Record<string, unknown> & { id: string };
};
const noMoneyMoved = async (w: World) => {
  expect(await balance(w.driverId)).toBe(w.driverBefore);
  expect(await balance(w.ownerId)).toBe(w.ownerBefore);
  expect(await WalletTransaction.countDocuments({ userId: { $in: [w.driverId, w.ownerId] }, requestKey: new RegExp(`^${energyKey(w.id)}`) })).toBe(0);
};

/** A booking written off: the ₹30 fee reached the owner once (with commission applied once), the energy never, the driver paid nothing more. */
async function expectFeePaidOnce(w: World, percent?: number) {
  const key = energyKey(w.id);
  const commission = commissionOn(FEE, percent);
  const net = FEE - commission;
  expect(await balance(w.driverId)).toBe(w.driverBefore);
  expect(await balance(w.ownerId)).toBe(w.ownerBefore + net);
  expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${key}#debit` })).toBe(0);
  const credits = await WalletTransaction.find({ userId: w.ownerId, requestKey: `${key}#earn` });
  expect(credits.map((c) => [c.direction, c.amountPaise])).toEqual(net > 0 ? [["credit", net]] : []);
  const records = await CommissionTransaction.find({ bookingId: w.id });
  expect(records.map((r) => [r.sessionKind, r.grossPaise, r.commissionPaise, r.ownerNetPaise, r.settlement])).toEqual(percent ? [["booking", FEE, commission, net, "retained"]] : []);
  const s = (await sessionOf(w)) as { status: string; ownerEarnedPaise?: number; payout?: { state: string; grossPaise: number; netPaise?: number } };
  expect([s.status, s.ownerEarnedPaise, s.payout?.state, s.payout?.grossPaise, s.payout?.netPaise]).toEqual(["written_off", FEE, "done", FEE, net]);
}

/* ====================================================================== the owner corrects the energy */

describe("owner energy correction", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("only the owner of the session's station may correct it", async () => {
        const w = await awaiting(kind);
        expect((await correct(await outsider(), w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(404); // another owner: it is not theirs
        expect((await correct(w.driverAgent, w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(403);
        expect((await correct(await adminAgent(), w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(403);
        expect((await request(app).patch(correctUrl(w)).send({ consumedKwh: 12, reason: OWNER_REASON })).status).toBe(401);
        expect(await dueNow(w)).toBe(DUE);
        expect(await auditOf(w)).toEqual([]);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(200);
      });

      it("needs a reason of at least 3 characters", async () => {
        const w = await awaiting(kind);
        for (const reason of ["", "  ", "ab", " a "]) expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason })).status).toBe(400);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12 })).status).toBe(400);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason: "x".repeat(301) })).status).toBe(400);
        expect(await auditOf(w)).toEqual([]);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason: "abc" })).status).toBe(200);
      });

      it("respects the battery capacity and needs energy: the boundaries", async () => {
        const w = await awaiting(kind);
        for (const consumedKwh of [0, 0.004, -1, 40.004, 40.01, 41, 1000, 1000.01, "12", null]) {
          const res = await correct(w.ownerAgent, w, { consumedKwh, reason: OWNER_REASON });
          expect(res.status, `consumedKwh ${String(consumedKwh)}`).toBe(400);
        }
        expect(await dueNow(w)).toBe(DUE);
        expect(await auditOf(w)).toEqual([]);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 0.01, reason: OWNER_REASON })).status).toBe(200); // the least: ₹0.12
        expect(await dueNow(w)).toBe(12);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 40, reason: OWNER_REASON })).status).toBe(200); // the most: the battery's size
        expect(await dueNow(w)).toBe(48_000);
      });

      it("the same energy as recorded is refused (nothing to correct)", async () => {
        const w = await awaiting(kind);
        expect((await correct(w.ownerAgent, w, { consumedKwh: KWH, reason: OWNER_REASON })).status).toBe(400);
        expect(await auditOf(w)).toEqual([]);
      });

      it("corrects upward and downward, prices it as always, and audits each correction in full", async () => {
        const w = await awaiting(kind);
        const sequence = [
          [12, 14_400],
          [5, 6_000],
          [20.5, 24_600],
        ] as const;
        let kwhBefore = KWH;
        let paiseBefore = DUE;
        for (const [kwh, paise] of sequence) {
          const res = await correct(w.ownerAgent, w, { consumedKwh: kwh, reason: OWNER_REASON });
          expect(res.status).toBe(200);
          const shown = kind === "booking" ? res.body.data.booking : res.body.data.walkIn;
          expect(shown.payment.consumedKwh).toBe(kwh);
          expect(await dueNow(w)).toBe(paise);
          expect((await sessionOf(w)) as { consumedPaise?: number }).toMatchObject({ consumedPaise: paise });
          const audit = await auditOf(w);
          expect(audit.at(-1)).toMatchObject({ action: "energy_corrected", actorRole: "owner", reason: OWNER_REASON, kwhBefore, kwhAfter: kwh, paiseBefore, paiseAfter: paise });
          expect(String(audit.at(-1)!.actorId)).toBe(w.ownerId);
          expect(audit.at(-1)!.at).toBeInstanceOf(Date);
          kwhBefore = kwh;
          paiseBefore = paise;
        }
        expect(await auditOf(w)).toHaveLength(3);
        // The driver sees the new amount in the session they already read.
        const seen = await driverSees(w);
        expect([seen.status, seen.consumedKwh, seen.consumedPaise]).toEqual(["awaiting_payment", 20.5, 24_600]);
        if (kind === "booking") expect(seen.energyDuePaise).toBe(24_600);
      });

      it("allows 3 corrections and refuses the 4th, without changing anything", async () => {
        const w = await awaiting(kind);
        for (const kwh of [11, 12, 13]) expect((await correct(w.ownerAgent, w, { consumedKwh: kwh, reason: OWNER_REASON })).status).toBe(200);
        const res = await correct(w.ownerAgent, w, { consumedKwh: 14, reason: OWNER_REASON });
        expect([res.status, res.body.code]).toEqual([409, "CORRECTION_LIMIT_REACHED"]);
        expect(await dueNow(w)).toBe(13 * TARIFF);
        expect(await auditOf(w)).toHaveLength(3);
      });

      it("tells the driver the new amount", async () => {
        const w = await awaiting(kind);
        await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON }).expect(200);
        const told = await Notification.find({ userId: w.driverId, title: "Energy corrected" });
        expect(told).toHaveLength(1);
        expect(told[0]!.body).toContain("12 kWh");
        expect(told[0]!.body).toContain("₹144.00");
        expect(told[0]!.body).toContain("₹120.00");
        expect(told[0]!.body).toContain(OWNER_REASON);
      });

      it("is refused once the payment is processing, debited, or complete, and the amount never changes", async () => {
        for (const crashAfter of ["claimed", "debited", "history", "completed"] as const) {
          const w = await awaiting(kind);
          await expect(makeEngine({ crashAfter }).engine.pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
          const res = await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON });
          expect(res.status, crashAfter).toBe(409);
          expect(res.body.code, crashAfter).toBe(crashAfter === "completed" ? "VALIDATION" : "PAYMENT_IN_PROGRESS");
          expect(await dueNow(w)).toBe(DUE);
          expect(await auditOf(w)).toEqual([]);
        }
      });

      it("is refused for a session that is not awaiting payment (and for one that does not exist)", async () => {
        const w = await awaiting(kind);
        await writeOff(await adminAgent(), w).expect(200);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(409);
        expect(
          (await w.ownerAgent.patch(kind === "booking" ? "/owner/bookings/not-an-id/energy-correction" : "/owner/walk-ins/not-an-id/energy-correction").send({ consumedKwh: 12, reason: OWNER_REASON }))
            .status,
        ).toBe(404);
      });

      it("a session from before payment records existed can be corrected, then paid", async () => {
        const w = await awaiting(kind);
        await model(kind).collection.updateOne({ _id: new mongoose.Types.ObjectId(w.id) }, { $unset: { payment: "", payout: "" } });
        await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON }).expect(200);
        await pay(w.driverAgent, w, { expectedAmountPaise: 14_400 }).expect(200);
        expect(await balance(w.driverId)).toBe(w.driverBefore - 14_400);
      });
    });
  }
});

/* ====================================================================== the driver confirms the amount */

describe("payment amount confirmation", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("a stale expected amount is refused with AMOUNT_CHANGED, and nothing is debited or changed", async () => {
        const w = await awaiting(kind);
        await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON }).expect(200);
        const before = await sessionOf(w);
        const res = await pay(w.driverAgent, w, { expectedAmountPaise: DUE });
        expect([res.status, res.body.code]).toEqual([409, "AMOUNT_CHANGED"]);
        await noMoneyMoved(w);
        const after = (await sessionOf(w)) as { status: string; payment?: { state?: string; gen?: number } };
        expect([after.status, after.payment?.state, after.payment?.gen]).toEqual(["awaiting_payment", undefined, undefined]);
        expect(after).toEqual(before);
      });

      it("the confirmed amount pays exactly that amount; omitting the field pays the current amount as before", async () => {
        const w = await awaiting(kind);
        await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON }).expect(200);
        await pay(w.driverAgent, w, { expectedAmountPaise: 14_400 }).expect(200);
        expect(await balance(w.driverId)).toBe(w.driverBefore - 14_400);
        const w2 = await awaiting(kind);
        await correct(w2.ownerAgent, w2, { consumedKwh: 5, reason: OWNER_REASON }).expect(200);
        const res = await pay(w2.driverAgent, w2); // no body at all
        expect(res.status).toBe(200);
        expect(await balance(w2.driverId)).toBe(w2.driverBefore - 6_000);
      });

      it("a malformed expected amount is a 400, and the legacy call with no body still works", async () => {
        const w = await awaiting(kind);
        for (const expectedAmountPaise of [0, -5, 1.5, "120", null]) expect((await pay(w.driverAgent, w, { expectedAmountPaise })).status, String(expectedAmountPaise)).toBe(400);
        expect((await pay(w.driverAgent, w, { other: 1 })).status).toBe(400);
        await noMoneyMoved(w);
        const bare = kind === "booking" ? await w.driverAgent.patch(`/bookings/${w.id}/pay`) : await w.driverAgent.post(`/walk-ins/${w.id}/pay`);
        expect(bare.status).toBe(200);
      });
    });
  }
});

/* ====================================================================== the admin writes off */

describe("admin write-off", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("only an admin may write off, with a reason of at least 10 characters", async () => {
        const w = await awaiting(kind);
        expect((await writeOff(w.ownerAgent, w)).status).toBe(403);
        expect((await writeOff(w.driverAgent, w)).status).toBe(403);
        expect((await request(app).patch(writeOffUrl(kind, w.id)).send({ reason: ADMIN_REASON })).status).toBe(401);
        const admin = await adminAgent();
        for (const reason of ["", "too short", "123456789", "         x"]) expect((await writeOff(admin, w, { reason })).status, reason).toBe(400);
        expect((await writeOff(admin, w, {})).status).toBe(400);
        expect((await writeOff(admin, w, { reason: "x".repeat(301) })).status).toBe(400);
        expect((await admin.patch(writeOffUrl(kind, "not-an-id")).send({ reason: ADMIN_REASON })).status).toBe(404);
        expect((await sessionOf(w)).status).toBe("awaiting_payment");
        const ok = await writeOff(admin, w, { reason: "1234567890" });
        expect([ok.status, ok.body.data.session.status, ok.body.data.session.kind]).toEqual([200, "written_off", kind]);
      });

      it("any admin may do it, and the audit entry names the admin, the reason and the amount left unpaid", async () => {
        const w = await awaiting(kind);
        const { account, agent } = await signedIn({ role: "admin" });
        await writeOff(agent, w).expect(200);
        const audit = await auditOf(w);
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ action: "written_off", actorRole: "admin", reason: ADMIN_REASON, kwhBefore: KWH, paiseBefore: DUE, paiseAfter: 0 });
        expect(String(audit[0]!.actorId)).toBe(account.id);
        const s = (await sessionOf(w)) as { status: string; payment?: { state?: string }; writtenOffAt?: Date };
        expect([s.status, s.payment?.state]).toEqual(["written_off", "written_off"]);
        expect(s.writtenOffAt).toBeInstanceOf(Date);
      });

      it("is final: a second write-off, a payment and a correction are all refused, and nothing moves", async () => {
        const w = await awaiting(kind);
        const admin = await adminAgent();
        await writeOff(admin, w).expect(200);
        expect((await writeOff(admin, w)).status).toBe(409);
        expect((await pay(w.driverAgent, w)).status).toBe(409);
        expect((await correct(w.ownerAgent, w, { consumedKwh: 12, reason: OWNER_REASON })).status).toBe(409);
        expect(await auditOf(w)).toHaveLength(1);
        expect(await balance(w.driverId)).toBe(w.driverBefore);
      });

      it("the driver sees a clear written-off state, and the driver and the owner are told", async () => {
        const w = await awaiting(kind);
        await writeOff(await adminAgent(), w).expect(200);
        const seen = await driverSees(w);
        expect([seen.status, seen.statusNote]).toEqual(["written_off", "EV Spot support closed this payment. Nothing more is due."]);
        expect(seen.energyDuePaise).toBeUndefined();
        const driverTold = await Notification.find({ userId: w.driverId, title: "Payment closed" });
        expect(driverTold).toHaveLength(1);
        expect(driverTold[0]!.body).toContain("not been charged");
        expect(driverTold[0]!.body).not.toContain(ADMIN_REASON); // the admin's reason stays in the audit
        expect(await Notification.countDocuments({ userId: w.ownerId, title: "Payment written off" })).toBe(1);
      });

      it("is refused while a payment is processing or after the money moved, and the session is untouched", async () => {
        for (const crashAfter of ["claimed", "debited", "history"] as const) {
          const w = await awaiting(kind);
          await expect(makeEngine({ crashAfter }).engine.pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
          const res = await writeOff(await adminAgent(), w);
          expect([res.status, res.body.code], crashAfter).toEqual([409, "PAYMENT_IN_PROGRESS"]);
          const s = (await sessionOf(w)) as { status: string; payment?: { state?: string; audit?: unknown[] } };
          expect([s.status, s.payment?.state, s.payment?.audit]).toEqual(["awaiting_payment", "processing", undefined]);
          // And recovery still completes the payment, once.
          await makeEngine({ later: LATER }).engine.pay(kind, w.driverId, w.id);
          expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
        }
      });

      it("a completed session cannot be written off", async () => {
        const w = await awaiting(kind);
        await pay(w.driverAgent, w).expect(200);
        expect((await writeOff(await adminAgent(), w)).status).toBe(409);
        expect((await sessionOf(w)).status).toBe("completed");
      });
    });
  }

  it("walk-in: moves no money at all, and the driver can ask for a new walk-in at once", async () => {
    const w = await awaiting("walk_in");
    // While it is awaiting payment the driver is blocked.
    expect((await w.driverAgent.post("/walk-ins").send({ stationId: w.stationId, carId: w.carId })).status).toBe(409);
    await putOnCommission(w.ownerId, 10);
    await writeOff(await adminAgent(), w).expect(200);
    await noMoneyMoved(w);
    expect(await CommissionTransaction.countDocuments({ bookingId: w.id })).toBe(0);
    const s = (await sessionOf(w)) as unknown as { active: boolean; payout?: unknown };
    expect([s.active, s.payout]).toEqual([false, undefined]);
    expect(((await driverSees(w)) as { active?: boolean }).active).toBe(false);
    const fresh = await w.driverAgent.post("/walk-ins").send({ stationId: w.stationId, carId: w.carId });
    expect(fresh.status).toBe(201);
    expect(fresh.body.data.walkIn.status).toBe("requested");
  });

  it("booking: the ₹30 fee is paid to the owner exactly once, the energy never, and the driver is not charged for it", async () => {
    for (const percent of [undefined, 10] as const) {
      const w = await awaiting("booking");
      if (percent) await putOnCommission(w.ownerId, percent);
      await writeOff(await adminAgent(), w).expect(200);
      await expectFeePaidOnce(w, percent);
      // Nothing, however it is repeated, pays the owner again or takes the energy.
      await makeEngine({ later: LATER }).engine.sweep();
      await makeEngine({ later: LATER }).engine.sweep();
      expect((await writeOff(await adminAgent(), w)).status).toBe(409);
      await expectFeePaidOnce(w, percent);
      expect((await balance(w.ownerId)) - w.ownerBefore).toBeLessThan(DUE); // the energy amount was never paid out
    }
  });

  it("booking: energy paid up front (an older booking) is refused, not silently kept", async () => {
    const w = await awaiting("booking");
    await Booking.updateOne({ _id: w.id }, { $set: { energyPaise: 500 } });
    const res = await writeOff(await adminAgent(), w);
    expect(res.status).toBe(409);
    expect((await sessionOf(w)).status).toBe("awaiting_payment");
  });
});

/* ====================================================================== crashes around a write-off */

describe("crashes around a booking write-off and the owner's fee", () => {
  for (const percent of [undefined, 10] as const) {
    const label = percent ? `${percent}% commission` : "no commission";

    it(`${label}: a crash right after the write-off is written leaves the fee payout durable, and the sweep pays it once`, async () => {
      const w = await awaiting("booking");
      if (percent) await putOnCommission(w.ownerId, percent);
      const { stuck } = makeStuck({ crashAfter: "write_off_written" });
      await expect(stuck.writeOff("booking", w.ownerId, w.id, ADMIN_REASON)).rejects.toBeInstanceOf(Crash);
      const s = (await sessionOf(w)) as { status: string; payout?: { state: string; grossPaise: number } };
      expect([s.status, s.payout?.state, s.payout?.grossPaise]).toEqual(["written_off", "pending", FEE]);
      expect(await balance(w.ownerId)).toBe(w.ownerBefore); // the owner has not been paid yet
      expect(await makeEngine({ later: LATER }).engine.sweep()).toMatchObject({ payouts: 1, failed: 0 });
      await expectFeePaidOnce(w, percent);
      expect(await makeEngine({ later: LATER }).engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
      await expectFeePaidOnce(w, percent);
    });

    for (const step of PAYOUT_STEPS) {
      it(`${label}: a crash after the payout step "${step}" is finished by the sweep, paying the fee and the commission once`, async () => {
        const w = await awaiting("booking");
        if (percent) await putOnCommission(w.ownerId, percent);
        const { stuck } = makeStuck({ engine: makeEngine({ crashAfter: step }).engine });
        const done = await stuck.writeOff("booking", w.ownerId, w.id, ADMIN_REASON); // the inline payout's crash is swallowed: the write-off stands
        expect(done.status).toBe("written_off");
        await makeEngine({ later: LATER }).engine.sweep();
        await expectFeePaidOnce(w, percent);
        expect(await makeEngine({ later: LATER }).engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
        await expectFeePaidOnce(w, percent);
      });
    }
  }

  it("a crash right after a correction is written leaves a consistent, payable session", async () => {
    for (const kind of KINDS) {
      const w = await awaiting(kind);
      const { stuck } = makeStuck({ crashAfter: "correction_written" });
      await expect(stuck.correctEnergy(kind, w.ownerId, w.id, 12, OWNER_REASON)).rejects.toBeInstanceOf(Crash);
      expect(await dueNow(w)).toBe(14_400); // the amount and its audit entry were written together
      expect(await auditOf(w)).toHaveLength(1);
      await expect(makeEngine().engine.pay(kind, w.driverId, w.id, DUE)).rejects.toMatchObject({ code: "AMOUNT_CHANGED" }); // the driver was never told
      await makeEngine().engine.pay(kind, w.driverId, w.id, 14_400);
      expect(await balance(w.driverId)).toBe(w.driverBefore - 14_400);
    }
  });
});

/* ====================================================================== races */

describe("races never charge an amount the driver was not shown", () => {
  const TRIALS = 8;

  for (const kind of KINDS) {
    it(`${kind}: an owner correction versus the driver's payment (confirming the old amount): the driver pays the old amount or is refused, never the new one`, async () => {
      const seen = { paid: 0, refused: 0 };
      for (let i = 0; i < TRIALS; i++) {
        const w = await awaiting(kind);
        const { stuck } = makeStuck();
        const { engine } = makeEngine();
        const [c, p] = await Promise.allSettled([stuck.correctEnergy(kind, w.ownerId, w.id, 12, OWNER_REASON), engine.pay(kind, w.driverId, w.id, DUE)]);
        const debited = w.driverBefore - (await balance(w.driverId));
        if (p.status === "fulfilled") {
          seen.paid++;
          expect(debited).toBe(DUE); // exactly what the driver confirmed
          expect(c.status).toBe("rejected"); // the correction came too late
          expect(await auditOf(w)).toEqual([]);
          expect(await dueNow(w)).toBe(DUE);
        } else {
          seen.refused++;
          expect(debited).toBe(0);
          expect(c.status).toBe("fulfilled");
          expect((p.reason as { code?: string }).code).toBe("AMOUNT_CHANGED");
          expect(await dueNow(w)).toBe(14_400);
          expect((await sessionOf(w)).status).toBe("awaiting_payment");
        }
      }
      expect(seen.paid + seen.refused).toBe(TRIALS);
    });

    it(`${kind}: an owner correction versus a payment that confirms nothing: what is debited is always the amount the session ended with`, async () => {
      for (let i = 0; i < TRIALS; i++) {
        const w = await awaiting(kind);
        const { stuck } = makeStuck();
        const [c, p] = await Promise.allSettled([stuck.correctEnergy(kind, w.ownerId, w.id, 12, OWNER_REASON), makeEngine().engine.pay(kind, w.driverId, w.id)]);
        const debited = w.driverBefore - (await balance(w.driverId));
        const s = (await sessionOf(w)) as { status: string; consumedPaise?: number; ownerEarnedPaise?: number };
        if (p.status === "fulfilled") {
          expect(s.status).toBe("completed");
          expect(debited).toBe(s.consumedPaise); // the debit is the recorded amount, whichever won
          if (c.status === "fulfilled")
            expect(debited).toBe(14_400); // corrected first, then paid at the new amount
          else expect(debited).toBe(DUE); // paid first, so the correction was refused
        } else {
          // The payment was refused because the amount moved under it: nothing taken.
          expect(debited).toBe(0);
          expect(c.status).toBe("fulfilled");
        }
        expect((await auditOf(w)).length).toBe(c.status === "fulfilled" ? 1 : 0);
      }
    });

    it(`${kind}: an admin write-off versus the driver's payment: exactly one wins, and the loser changes nothing`, async () => {
      const seen = { paid: 0, writtenOff: 0 };
      for (let i = 0; i < TRIALS; i++) {
        const w = await awaiting(kind);
        const percent = i % 2 === 0 ? 10 : undefined;
        if (percent) await putOnCommission(w.ownerId, percent);
        const { stuck } = makeStuck();
        const [wo, p] = await Promise.allSettled([stuck.writeOff(kind, w.ownerId, w.id, ADMIN_REASON), makeEngine().engine.pay(kind, w.driverId, w.id, DUE)]);
        await makeEngine({ later: LATER }).engine.sweep(); // finish any payout the winner left pending
        expect([wo.status, p.status].filter((x) => x === "fulfilled")).toHaveLength(1);
        const s = await sessionOf(w);
        if (p.status === "fulfilled") {
          seen.paid++;
          expect(s.status).toBe("completed");
          expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
          expect(await auditOf(w)).toEqual([]);
          const gross = (kind === "booking" ? FEE : 0) + DUE;
          expect(await balance(w.ownerId)).toBe(w.ownerBefore + gross - commissionOn(gross, percent));
        } else {
          seen.writtenOff++;
          expect(s.status).toBe("written_off");
          expect(await balance(w.driverId)).toBe(w.driverBefore); // not charged for the energy
          expect(await auditOf(w)).toHaveLength(1);
          if (kind === "booking") await expectFeePaidOnce(w, percent);
          else await noMoneyMoved(w);
        }
      }
      expect(seen.paid + seen.writtenOff).toBe(TRIALS);
    });

    for (const first of ["write-off", "correction"] as const) {
      it(`${kind}: an overlapping admin write-off and owner correction: exactly one wins, the ${first} writing first`, async () => {
        const w = await awaiting(kind);
        const { stuck } = makeStuck();
        const [wo, c] = await overlapping(
          model(kind) as typeof Booking,
          first,
          () => stuck.writeOff(kind, w.ownerId, w.id, ADMIN_REASON),
          () => stuck.correctEnergy(kind, w.ownerId, w.id, 12, OWNER_REASON),
        );
        expect([wo!.status, c!.status]).toEqual(first === "write-off" ? ["fulfilled", "rejected"] : ["rejected", "fulfilled"]);
        const audit = await auditOf(w);
        expect(audit).toHaveLength(1);
        const s = await sessionOf(w);
        if (wo!.status === "fulfilled") {
          expect([s.status, audit[0]!.action]).toEqual(["written_off", "written_off"]);
          expect(await dueNow(w)).toBe(DUE); // a write-off leaves the recorded amount as it was
        } else {
          expect([s.status, audit[0]!.action]).toEqual(["awaiting_payment", "energy_corrected"]);
          expect(await dueNow(w)).toBe(14_400);
        }
      });
    }

    it(`${kind}: simultaneous corrections each apply in turn or are refused; the audit chain is unbroken and never exceeds 3`, async () => {
      for (let i = 0; i < 4; i++) {
        const w = await awaiting(kind);
        const { stuck } = makeStuck();
        const results = await Promise.allSettled([11, 12, 13, 14, 15, 16].map((kwh) => stuck.correctEnergy(kind, w.ownerId, w.id, kwh, `${OWNER_REASON} ${kwh}`)));
        const won = results.filter((r) => r.status === "fulfilled").length;
        for (const r of results) if (r.status === "rejected") expect((r.reason as { statusCode?: number }).statusCode).toBe(409);
        const audit = await auditOf(w);
        const s = (await sessionOf(w)) as { payment?: { corrections?: number }; consumedKwh?: number };
        expect(won).toBeGreaterThanOrEqual(1);
        expect(won).toBeLessThanOrEqual(3);
        expect(audit).toHaveLength(won);
        expect(s.payment?.corrections).toBe(won);
        // Each entry starts from where the one before it ended, and the session holds where the last one ended.
        let kwh = KWH;
        let paise = DUE;
        for (const e of audit) {
          expect([e.kwhBefore, e.paiseBefore]).toEqual([kwh, paise]);
          kwh = e.kwhAfter as number;
          paise = e.paiseAfter as number;
        }
        expect([s.consumedKwh, await dueNow(w)]).toEqual([kwh, paise]);
      }
    });

    it(`${kind}: simultaneous write-offs make one write-off, one audit entry, and (for a booking) one fee payout`, async () => {
      for (const percent of [undefined, 10] as const) {
        const w = await awaiting(kind);
        if (percent) await putOnCommission(w.ownerId, percent);
        const { stuck } = makeStuck();
        const results = await Promise.allSettled(Array.from({ length: 6 }, () => stuck.writeOff(kind, w.ownerId, w.id, ADMIN_REASON)));
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        for (const r of results) if (r.status === "rejected") expect((r.reason as { statusCode?: number }).statusCode).toBe(409);
        expect(await auditOf(w)).toHaveLength(1);
        await makeEngine({ later: LATER }).engine.sweep();
        if (kind === "booking") await expectFeePaidOnce(w, percent);
        else await noMoneyMoved(w);
      }
    });
  }

  it("a payment claimed at an older payment revision is refused even if the amount is unchanged", async () => {
    // Owner corrects to 12 kWh and then back to 10 kWh (the same amount as at first): a claim made on the first reading must still fail.
    const w = await awaiting("walk_in");
    const read = await WalkIn.findById(w.id); // the driver's screen, before the corrections
    const { stuck } = makeStuck();
    await stuck.correctEnergy("walk_in", w.ownerId, w.id, 12, OWNER_REASON);
    await stuck.correctEnergy("walk_in", w.ownerId, w.id, KWH, OWNER_REASON);
    expect(await dueNow(w)).toBe(DUE);
    const claim = await WalkIn.findOneAndUpdate(
      {
        _id: read!._id,
        status: "awaiting_payment",
        consumedPaise: DUE,
        $and: [{ $or: [{ "payment.state": { $exists: false } }, { "payment.state": "due" }] }, revisionFilter(read!.payment)], // the real pin the claim uses
      },
      { $set: { "payment.state": "processing" } },
    );
    expect(claim).toBeNull();
    expect(((await sessionOf(w)) as { payment?: { state?: string } }).payment?.state).toBeUndefined();
  });
});
