/*
 * Phase 7a: the driver's payment for the energy and the owner's payout, for bookings and walk-ins, against a throwaway MongoDB.
 * The real app and database. Where a test needs a crash, it builds its own engine with `afterStep`, which throws after a chosen
 * write boundary (the process "dies" there, leaving exactly what that write left); recovery is then proved twice, once by the
 * driver paying again and once by the sweep, each with a clock two minutes later (the 60 s lease has passed). After every
 * recovery the same invariants are checked: the driver is debited exactly the amount due, once; the owner is credited exactly
 * once; there is at most one commission record; and everything adds up to the paise.
 */
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { setupIntegration, type Agent } from "../../test/integration";

const { app, signedIn } = await setupIntegration("evspot_energy_payment_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { OwnerSubscription, CommissionTransaction } = await import("../../../../server/src/modules/subscription/models/subscription.model.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService, PAYMENT_STEPS, PAYOUT_STEPS } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { PAYMENT_LEASE_MS, PAYOUT_RETRY_BASE_MS, energyKey } = await import("./energyPayment.constants");
const { ensureEnergyPaymentIndexes } = await import("./energyPayment.indexes");
const { ENERGY_PAYMENT_INDEXES } = await import("./energyPayment.types");
type PaymentStep = import("./energyPayment.service").PaymentStep;
type SessionKind = import("./energyPayment.service").SessionKind;

const TARIFF = 1200; // ₹12 per kWh
const FEE = 3000; // ₹30 booking fee
const KWH = 10;
const DUE = KWH * TARIFF; // ₹120
const SOC = { socCurrent: 20, socTarget: 80 };
const KINDS: SessionKind[] = ["booking", "walk_in"];

class Crash extends Error {
  constructor(readonly step: string) {
    super(`crash after ${step}`);
  }
}

const walletService = () => new WalletService(new WalletRepository(), true);
/** An engine for the test. `afterStep` and `now` are its test seams; the money code is the real one. */
function makeEngine(options: { crashAfter?: PaymentStep; later?: number } = {}) {
  const notify = vi.fn().mockResolvedValue(undefined);
  const engine = new EnergyPaymentService([bookingAdapter, walkInAdapter], walletService(), new CommissionService(new SubscriptionRepository()), notify, {
    ...(options.crashAfter
      ? {
          afterStep: (step: PaymentStep) =>
            void (
              step === options.crashAfter &&
              (() => {
                throw new Crash(step);
              })()
            ),
        }
      : {}),
    ...(options.later ? { now: () => new Date(Date.now() + options.later!) } : {}),
  });
  return { engine, notify };
}
/** A clock two minutes on: the lease has passed, and a payout's first try is due. */
const LATER = PAYMENT_LEASE_MS + 60_000;

let counter = 0;
const balance = async (userId: string): Promise<number> => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;

interface World {
  kind: SessionKind;
  id: string;
  ownerId: string;
  driverId: string;
  driverBefore: number;
  ownerBefore: number;
  gross: number;
  ownerAgent: Agent;
  driverAgent: Agent;
}

/** A finished session awaiting the driver's payment: a booking (₹30 fee taken, energy due) or a walk-in (energy due). */
async function awaiting(kind: SessionKind, o: { kwh?: number; walletPaise?: number } = {}): Promise<World> {
  const kwh = o.kwh ?? KWH;
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${9000 + n}`,
    ownerId: owner.id,
    name: `Energy Pay Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-EP-${3000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  expect(car.status).toBe(201);
  await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  const carId = car.body.data.car.id as string;

  let id: string;
  if (kind === "booking") {
    const startsAt = new Date();
    startsAt.setUTCDate(startsAt.getUTCDate() + 2);
    startsAt.setUTCHours(4, 30, 0, 0); // 10:00 India time
    const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId: station.id, carId, startsAt: startsAt.toISOString(), chargerIndex: 0 });
    expect(booked.status).toBe(201);
    id = booked.body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: kwh }).expect(200);
  } else {
    const asked = await driverAgent.post("/walk-ins").send({ stationId: station.id, carId });
    expect(asked.status).toBe(201);
    id = asked.body.data.walkIn.id as string;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: kwh }).expect(200);
  }
  if (o.walletPaise !== undefined) await Wallet.updateOne({ userId: driver.id }, { $set: { balancePaise: o.walletPaise } });
  const due = Math.round(kwh * TARIFF);
  return {
    kind,
    id,
    ownerId: owner.id,
    driverId: driver.id,
    driverBefore: await balance(driver.id),
    ownerBefore: await balance(owner.id),
    gross: kind === "booking" ? FEE + due : due,
    ownerAgent,
    driverAgent,
  };
}

/** Puts the owner on the commission plan (in place of the fixed plan the test owner has). */
const putOnCommission = (ownerId: string, percent: number) =>
  OwnerSubscription.updateOne(
    { ownerId },
    {
      $set: { planType: "commission", pricing: { planVersion: 1, commissionPercent: percent }, paymentStatus: "not_required", renewalStatus: "not_applicable" },
      $unset: { expiryDate: "", startDate: "" },
    },
  );
const putOnFixed = (ownerId: string) =>
  OwnerSubscription.updateOne({ ownerId }, { $set: { planType: "fixed", pricing: { planVersion: 1, monthlyAmountPaise: 50_000 }, paymentStatus: "paid", renewalStatus: "scheduled" } });

const sessionOf = async (w: World) => (w.kind === "booking" ? await Booking.findById(w.id) : await WalkIn.findById(w.id))!;
const dueOf = (w: World) => (w.kind === "booking" ? DUE : DUE);
const commissionOn = (gross: number, percent?: number) => (percent ? Math.min(gross, Math.round((gross * percent) / 100)) : 0);
const markersOf = async (userId: string) => ((await Wallet.findOne({ userId }).select("+energyMarkers").lean())?.energyMarkers ?? []).map((m) => m.key);

/** The whole of what "paid exactly once" means, to the paise. */
async function expectPaidOnce(w: World, percent?: number) {
  const key = energyKey(w.id);
  const commission = commissionOn(w.gross, percent);
  const net = w.gross - commission;
  expect(await balance(w.driverId)).toBe(w.driverBefore - dueOf(w));
  expect(await balance(w.ownerId)).toBe(w.ownerBefore + net);
  const debits = await WalletTransaction.find({ userId: w.driverId, requestKey: `${key}#debit` });
  expect(debits.map((d) => [d.direction, d.amountPaise])).toEqual([["debit", dueOf(w)]]);
  const credits = await WalletTransaction.find({ userId: w.ownerId, requestKey: `${key}#earn` });
  expect(credits.map((c) => [c.direction, c.amountPaise])).toEqual(net > 0 ? [["credit", net]] : []);
  expect((await markersOf(w.driverId)).filter((k) => k === key)).toHaveLength(1);
  expect((await markersOf(w.ownerId)).filter((k) => k === `${key}#earn`)).toHaveLength(net > 0 ? 1 : 0);
  const records = await CommissionTransaction.find({ bookingId: w.id });
  expect(records.map((r) => [r.sessionKind, r.grossPaise, r.commissionPaise, r.ownerNetPaise, r.settlement])).toEqual(percent ? [[w.kind, w.gross, commission, net, "retained"]] : []);
  const s = await sessionOf(w);
  expect([s.status, s.payment?.state, s.payout?.state, s.payout?.netPaise]).toEqual(["completed", "paid", "done", net]);
}

/* ====================================================================== the payment attempt */

describe("paying for the energy: one debit, once, however it is repeated or interrupted", () => {
  for (const kind of KINDS) {
    it(`${kind}: pays, completes, credits the owner, and leaves everything in order`, async () => {
      const w = await awaiting(kind);
      expect((await sessionOf(w)).payment).toBeUndefined(); // a session as the owner left it: no attempt recorded yet (so every older session is the same)
      const { engine, notify } = makeEngine();
      const done = await engine.pay(kind, w.driverId, w.id);
      expect(done.status).toBe("completed");
      await expectPaidOnce(w);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]![0]).toBe(w.ownerId);
    });

    it(`${kind}: with the owner on the commission plan, the commission is taken once and the owner credited the net`, async () => {
      const w = await awaiting(kind);
      await putOnCommission(w.ownerId, 10);
      await makeEngine().engine.pay(kind, w.driverId, w.id);
      await expectPaidOnce(w, 10);
    });

    it(`${kind}: a commission of 100% credits the owner nothing, still settles the record, and finishes`, async () => {
      const w = await awaiting(kind);
      await putOnCommission(w.ownerId, 100);
      await makeEngine().engine.pay(kind, w.driverId, w.id);
      await expectPaidOnce(w, 100);
    });

    it(`${kind}: a repeat after it was paid is refused, and nothing moves`, async () => {
      const w = await awaiting(kind);
      const { engine } = makeEngine();
      await engine.pay(kind, w.driverId, w.id);
      await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 });
      await expectPaidOnce(w);
    });

    it(`${kind}: eight simultaneous requests make one payment, and the other seven are refused`, async () => {
      const w = await awaiting(kind);
      await putOnCommission(w.ownerId, 10);
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => makeEngine().engine.pay(kind, w.driverId, w.id)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ statusCode: 409 });
      await expectPaidOnce(w, 10);
    });

    it(`${kind}: with too little in the wallet nothing moves, the claim is released, and paying after a top-up works`, async () => {
      const w = await awaiting(kind, { walletPaise: DUE - 1 });
      const { engine } = makeEngine();
      await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 400, code: "INSUFFICIENT_BALANCE" });
      expect(await balance(w.driverId)).toBe(DUE - 1);
      expect(await balance(w.ownerId)).toBe(w.ownerBefore);
      const s = await sessionOf(w);
      expect([s.status, s.payment?.state, s.payment?.claimToken]).toEqual(["awaiting_payment", "due", undefined]);
      expect(await markersOf(w.driverId)).not.toContain(energyKey(w.id));
      // The same request again is refused the same way (the claim does not stay held), and then succeeds once the money is there.
      await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE" });
      await Wallet.updateOne({ userId: w.driverId }, { $set: { balancePaise: 100_000 } });
      w.driverBefore = 100_000;
      await engine.pay(kind, w.driverId, w.id);
      await expectPaidOnce(w);
    });

    it(`${kind}: a session that is not the driver's, or not awaiting payment, is refused without touching the wallet`, async () => {
      const w = await awaiting(kind);
      const other = await signedIn();
      const { engine } = makeEngine();
      await expect(engine.pay(kind, other.account.id, w.id)).rejects.toMatchObject({ statusCode: 404 });
      await expect(engine.pay(kind, w.driverId, "not-an-id")).rejects.toMatchObject({ statusCode: 404 });
      expect(await balance(w.driverId)).toBe(w.driverBefore);
    });
  }

  it("a request that arrives while another attempt holds the session (inside the lease) is refused; after the lease it takes the attempt over", async () => {
    const w = await awaiting("walk_in");
    await expect(makeEngine({ crashAfter: "claimed" }).engine.pay("walk_in", w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
    expect((await sessionOf(w)).payment?.state).toBe("processing");
    await expect(makeEngine().engine.pay("walk_in", w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 });
    expect(await balance(w.driverId)).toBe(w.driverBefore); // nothing was taken by the refused request
    await makeEngine({ later: LATER }).engine.pay("walk_in", w.driverId, w.id);
    await expectPaidOnce(w);
    expect((await sessionOf(w)).payment?.gen).toBe(2); // the first claim, and the takeover
  });
});

/* ====================================================================== a crash after every payment step */

describe("a crash after each write of the payment attempt", () => {
  /** What each step has written when the process dies right after it. */
  const STATE_AFTER: Record<(typeof PAYMENT_STEPS)[number], { driverDebited: boolean; status: string; payment: string; payout?: string; history: boolean }> = {
    claimed: { driverDebited: false, status: "awaiting_payment", payment: "processing", history: false },
    debited: { driverDebited: true, status: "awaiting_payment", payment: "processing", history: false },
    history: { driverDebited: true, status: "awaiting_payment", payment: "processing", history: true },
    completed: { driverDebited: true, status: "completed", payment: "paid", payout: "pending", history: true },
  };

  for (const kind of KINDS) {
    for (const step of PAYMENT_STEPS) {
      const crashed = async (percent?: number) => {
        const w = await awaiting(kind);
        if (percent) await putOnCommission(w.ownerId, percent);
        await expect(makeEngine({ crashAfter: step }).engine.pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
        const want = STATE_AFTER[step];
        const s = await sessionOf(w);
        expect([s.status, s.payment?.state, s.payout?.state]).toEqual([want.status, want.payment, want.payout]);
        expect(await balance(w.driverId)).toBe(want.driverDebited ? w.driverBefore - DUE : w.driverBefore);
        expect(await balance(w.ownerId)).toBe(w.ownerBefore); // nobody has paid the owner yet
        expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${energyKey(w.id)}#debit` })).toBe(want.history ? 1 : 0);
        return w;
      };

      it(`${kind}, after "${step}": the driver paying again finishes it, with one debit and one credit`, async () => {
        const w = await crashed(10);
        const { engine } = makeEngine({ later: LATER });
        if (step === "completed") {
          await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 }); // it was paid: nothing to pay
          expect(await engine.sweep()).toMatchObject({ payouts: 1, failed: 0 });
        } else {
          await engine.pay(kind, w.driverId, w.id);
        }
        await expectPaidOnce(w, 10);
      });

      it(`${kind}, after "${step}": the sweep finishes it (or, if no money moved, releases the claim and takes none)`, async () => {
        const w = await crashed(10);
        const { engine } = makeEngine({ later: LATER });
        const swept = await engine.sweep();
        if (step === "claimed") {
          expect(swept).toMatchObject({ resumed: 0, released: 1, failed: 0 });
          expect(await balance(w.driverId)).toBe(w.driverBefore); // the sweep never takes money
          expect((await sessionOf(w)).payment?.state).toBe("due");
          await engine.pay(kind, w.driverId, w.id);
        } else if (step === "completed") {
          expect(swept).toMatchObject({ payouts: 1, failed: 0 });
        } else {
          expect(swept).toMatchObject({ resumed: 1, failed: 0 });
        }
        await expectPaidOnce(w, 10);
        // A second pass has nothing to do and changes nothing.
        expect(await engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
        await expectPaidOnce(w, 10);
      });
    }
  }

  it("the sweep leaves an attempt alone while its lease is running", async () => {
    const w = await awaiting("booking");
    await expect(makeEngine({ crashAfter: "debited" }).engine.pay("booking", w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
    expect(await makeEngine().engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
    expect((await sessionOf(w)).payment?.state).toBe("processing");
  });

  it("a crash after the debit is recovered even when the owner's plan changed meanwhile (the amount is the one frozen at the claim)", async () => {
    const w = await awaiting("walk_in");
    await expect(makeEngine({ crashAfter: "debited" }).engine.pay("walk_in", w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
    await putOnCommission(w.ownerId, 10);
    await makeEngine({ later: LATER }).engine.pay("walk_in", w.driverId, w.id);
    await expectPaidOnce(w, 10);
  });
});

/* ====================================================================== a crash after every payout step */

describe("a crash after each write of the owner's payout", () => {
  for (const kind of KINDS) {
    for (const percent of [undefined, 10] as const) {
      for (const step of PAYOUT_STEPS) {
        it(`${kind}, ${percent ? `${percent}% commission` : "no commission"}, after "${step}": the sweep applies the rest, once`, async () => {
          const w = await awaiting(kind);
          if (percent) await putOnCommission(w.ownerId, percent);
          const key = energyKey(w.id);
          const net = w.gross - commissionOn(w.gross, percent);

          // The driver's payment completes; the payout dies partway (the driver is not told: the payment is done).
          const crashing = makeEngine({ crashAfter: step });
          const done = await crashing.engine.pay(kind, w.driverId, w.id);
          expect(done.status).toBe("completed");
          expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);

          // What the payout had written when it died.
          const s = await sessionOf(w);
          const ownerBalance = await balance(w.ownerId);
          const creditedBy = PAYOUT_STEPS.indexOf("owner_credited");
          const at = PAYOUT_STEPS.indexOf(step);
          expect(s.payout?.state).toBe(at >= PAYOUT_STEPS.indexOf("payout_done") ? "done" : "pending");
          expect(s.payout?.netPaise).toBe(at >= PAYOUT_STEPS.indexOf("payout_decided") ? net : undefined);
          expect(ownerBalance).toBe(w.ownerBefore + (at >= creditedBy ? net : 0));
          expect((await markersOf(w.ownerId)).includes(`${key}#earn`)).toBe(at >= creditedBy);
          expect(await WalletTransaction.countDocuments({ userId: w.ownerId, requestKey: `${key}#earn` })).toBe(at >= PAYOUT_STEPS.indexOf("owner_history") ? 1 : 0);
          const record = await CommissionTransaction.findOne({ bookingId: w.id });
          expect(record?.settlement).toBe(percent ? (at >= PAYOUT_STEPS.indexOf("commission_settled") ? "retained" : "pending_owner_credit") : undefined);

          // The sweep (its clock past the first try) finishes it. If the payout was already done, there is nothing for it to do.
          const sweeper = makeEngine({ later: LATER });
          expect(await sweeper.engine.sweep()).toMatchObject({ payouts: at >= PAYOUT_STEPS.indexOf("payout_done") ? 0 : 1, failed: 0 });
          await expectPaidOnce(w, percent);
          expect(await sweeper.engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
          await expectPaidOnce(w, percent);
        });
      }
    }
  }

  it("what the owner is credited is decided once: a plan change after the decision does not change it, and the retry credits the decided net", async () => {
    const w = await awaiting("walk_in");
    await putOnCommission(w.ownerId, 10);
    await makeEngine({ crashAfter: "payout_decided" }).engine.pay("walk_in", w.driverId, w.id);
    expect((await sessionOf(w)).payout?.netPaise).toBe(w.gross - commissionOn(w.gross, 10));
    await putOnFixed(w.ownerId); // no commission plan now
    await makeEngine({ later: LATER }).engine.sweep();
    await expectPaidOnce(w, 10);
  });

  it("a commission record that exists before the decision is stored is reused, never recreated or skipped (the record is the authority, not 'already processed')", async () => {
    const w = await awaiting("booking");
    await putOnCommission(w.ownerId, 10);
    await makeEngine({ crashAfter: "commission_record" }).engine.pay("booking", w.driverId, w.id);
    expect(await CommissionTransaction.countDocuments({ bookingId: w.id })).toBe(1);
    expect((await sessionOf(w)).payout?.netPaise).toBeUndefined();
    await putOnFixed(w.ownerId); // the plan is gone, but the record that was made stands
    await makeEngine({ later: LATER }).engine.sweep();
    await expectPaidOnce(w, 10);
  });

  it("a payout that cannot be applied stays pending and is retried later, with its next try pushed out", async () => {
    const w = await awaiting("walk_in");
    await makeEngine({ crashAfter: "payout_decided" }).engine.pay("walk_in", w.driverId, w.id);
    // A sweep too early finds it not yet due.
    expect(await makeEngine().engine.sweep()).toMatchObject({ payouts: 0 });
    const before = (await sessionOf(w)).payout!;
    expect(before.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    // A sweep that fails midway leaves it pending, with the attempt counted and the next try later still.
    const failing = makeEngine({ later: LATER, crashAfter: "owner_credited" });
    expect(await failing.engine.sweep()).toMatchObject({ payouts: 0, failed: 1 });
    const after = (await sessionOf(w)).payout!;
    expect([after.state, after.attempts]).toEqual(["pending", 1]);
    expect(after.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + LATER);
    // The owner's credit did happen before that failure, and the next sweep does not credit it again.
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + w.gross);
    await makeEngine({ later: LATER * 20 }).engine.sweep();
    await expectPaidOnce(w);
  });
});

/* ====================================================================== sessions from before, and the no-energy completion */

describe("older sessions and the completion with no energy", () => {
  it("a completed session from before payouts were recorded has nothing pending, and the sweep leaves it alone", async () => {
    const w = await awaiting("walk_in");
    await WalkIn.updateOne({ _id: w.id }, { $set: { status: "completed", active: false, ownerEarnedPaise: DUE } });
    const owner = await balance(w.ownerId);
    expect(await makeEngine({ later: LATER }).engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
    expect(await balance(w.ownerId)).toBe(owner);
  });

  it("a session awaiting payment with no payment record at all (as every older one is) is payable", async () => {
    for (const kind of KINDS) {
      const w = await awaiting(kind);
      await (kind === "booking" ? Booking : WalkIn).collection.updateOne({ _id: new (await import("mongoose")).default.Types.ObjectId(w.id) }, { $unset: { payment: "", payout: "" } });
      await makeEngine().engine.pay(kind, w.driverId, w.id);
      await expectPaidOnce(w);
    }
  });

  it("a booking that ends with no energy completes at once, and the owner's fee payout is recorded with it and applied once (with commission once)", async () => {
    for (const percent of [undefined, 10] as const) {
      const n = ++counter;
      const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
      if (percent) await putOnCommission(owner.id, percent);
      const station = await Station.create({
        code: `EVS-${9500 + n}`,
        ownerId: owner.id,
        name: `No Energy Hub ${n}`,
        address: "Kochi",
        latitude: 9.98,
        longitude: 76.28,
        connectors: [{ type: "CCS2", powerKw: 60 }],
        providerType: "station_owner",
        reviewStatus: "approved",
        tariffPaisePerKwh: TARIFF,
      });
      const { account: driver, agent: driverAgent } = await signedIn();
      const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-NE-${4000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
      await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
      const startsAt = new Date();
      startsAt.setUTCDate(startsAt.getUTCDate() + 3);
      startsAt.setUTCHours(4, 30, 0, 0);
      const booked = await driverAgent.post("/bookings").send({ ...SOC, stationId: station.id, carId: car.body.data.car.id, startsAt: startsAt.toISOString(), chargerIndex: 0 });
      const id = booked.body.data.booking.id as string;
      await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
      await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
      const res = await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 0 });
      expect(res.status).toBe(200);

      const commission = commissionOn(FEE, percent);
      const saved = await Booking.findById(id);
      expect([saved?.status, saved?.payout?.state, saved?.payout?.grossPaise]).toEqual(["completed", "done", FEE]);
      expect(await balance(owner.id)).toBe(FEE - commission);
      expect(await WalletTransaction.countDocuments({ userId: owner.id, requestKey: `${energyKey(id)}#earn` })).toBe(1);
      expect(await CommissionTransaction.countDocuments({ bookingId: id })).toBe(percent ? 1 : 0);
      expect(await balance(driver.id)).toBe(100_000 - FEE); // the driver paid the fee and nothing more
    }
  });

  it("a no-energy completion whose payout was recorded but not applied is finished by the sweep, once", async () => {
    const w = await awaiting("booking", { kwh: KWH });
    // As the completion update leaves a booking when the process dies right after it: completed, the payout pending, nothing credited.
    await Booking.updateOne(
      { _id: w.id },
      { $set: { status: "completed", energyDuePaise: 0, consumedPaise: 0, payout: { state: "pending", grossPaise: FEE, attempts: 0, nextAttemptAt: new Date(Date.now() + PAYOUT_RETRY_BASE_MS) } } },
    );
    const { engine } = makeEngine({ later: LATER });
    expect(await engine.sweep()).toMatchObject({ payouts: 1, failed: 0 });
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + FEE);
    expect(await engine.sweep()).toMatchObject({ payouts: 0 });
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + FEE);
  });
});

/* ====================================================================== over HTTP, as before */

describe("the endpoints behave as they did", () => {
  it("walk-in: three simultaneous payments give 200, 409, 409; the driver is debited once and the owner paid once", async () => {
    const w = await awaiting("walk_in");
    await putOnCommission(w.ownerId, 10);
    const results = await Promise.all([1, 2, 3].map(() => w.driverAgent.post(`/walk-ins/${w.id}/pay`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(results.find((r) => r.status === 200)?.body.data.walkIn).toMatchObject({ status: "completed", active: false });
    await expectPaidOnce(w, 10);
    expect((await w.driverAgent.post(`/walk-ins/${w.id}/pay`)).status).toBe(409);
    await expectPaidOnce(w, 10);
  });

  it("booking: a payment over HTTP completes the booking with the same body, and a repeat is 409", async () => {
    const w = await awaiting("booking");
    const res = await w.driverAgent.patch(`/bookings/${w.id}/pay`);
    expect(res.status).toBe(200);
    expect(res.body.data.booking).toMatchObject({ id: w.id, status: "completed" });
    expect((await w.driverAgent.patch(`/bookings/${w.id}/pay`)).status).toBe(409);
    await expectPaidOnce(w);
  });

  it("a walk-in's commission is recorded against the walk-in, marked as one, and counted once", async () => {
    const w = await awaiting("walk_in");
    await putOnCommission(w.ownerId, 10);
    await w.driverAgent.post(`/walk-ins/${w.id}/pay`).expect(200);
    const records = await CommissionTransaction.find({ bookingId: w.id });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ sessionKind: "walk_in", grossPaise: DUE, commissionPercent: 10 });
    expect(await Booking.countDocuments({ _id: w.id })).toBe(0); // the id is a walk-in's, not a booking's
  });

  it("an owner is paid in the owner's own wallet and cannot pay for the driver", async () => {
    const w = await awaiting("walk_in");
    const res = await request(app).post(`/walk-ins/${w.id}/pay`);
    expect([401, 403]).toContain(res.status);
    expect((await w.ownerAgent.post(`/walk-ins/${w.id}/pay`)).status).toBe(403);
    expect(await balance(w.driverId)).toBe(w.driverBefore);
  });
});

/* ====================================================================== the wallet's markers */

describe("the wallet: energy markers", () => {
  const repo = new WalletRepository();
  const newUser = async () => (await signedIn()).account.id;
  const fund = async (userId: string, paise: number) => void (await Wallet.findOneAndUpdate({ userId }, { $set: { balancePaise: paise } }, { upsert: true }));

  it("takes the money and writes the marker in one update, and a repeat takes nothing", async () => {
    const u = await newUser();
    await fund(u, 10_000);
    const first = await repo.debitEnergyOnce(u, 2_500, "energy:k1", new Date());
    expect(first).toMatchObject({ status: "debited", marker: { key: "energy:k1", amountPaise: 2_500, balanceAfterPaise: 7_500 } });
    expect(await balance(u)).toBe(7_500);
    const again = await repo.debitEnergyOnce(u, 2_500, "energy:k1", new Date());
    expect(again).toMatchObject({ status: "already", marker: { amountPaise: 2_500, balanceAfterPaise: 7_500 } });
    expect(await balance(u)).toBe(7_500);
    expect(await markersOf(u)).toEqual(["energy:k1"]);
  });

  it("refuses, and records nothing, when the balance is short", async () => {
    const u = await newUser();
    await fund(u, 100);
    expect(await repo.debitEnergyOnce(u, 101, "energy:k2", new Date())).toEqual({ status: "insufficient" });
    expect(await balance(u)).toBe(100);
    expect(await markersOf(u)).toEqual([]);
    expect(await repo.debitEnergyOnce(await newUser(), 1, "energy:k2", new Date())).toEqual({ status: "insufficient" }); // a wallet that does not exist
  });

  it("ten simultaneous debits for one key take the money once", async () => {
    const u = await newUser();
    await fund(u, 10_000);
    const results = await Promise.all(Array.from({ length: 10 }, () => repo.debitEnergyOnce(u, 4_000, "energy:k3", new Date())));
    expect(results.filter((r) => r.status === "debited")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already")).toHaveLength(9);
    expect(await balance(u)).toBe(6_000);
  });

  it("different keys are different payments", async () => {
    const u = await newUser();
    await fund(u, 10_000);
    await repo.debitEnergyOnce(u, 1_000, "energy:a", new Date());
    await repo.debitEnergyOnce(u, 1_000, "energy:b", new Date());
    expect(await balance(u)).toBe(8_000);
    expect((await markersOf(u)).sort()).toEqual(["energy:a", "energy:b"]);
  });

  it("credits an owner once per key, creating their wallet if they have none, and ten at once credit once", async () => {
    const u = await newUser();
    expect(await Wallet.findOne({ userId: u })).toBeNull();
    const results = await Promise.all(Array.from({ length: 10 }, () => repo.creditEnergyOnce(u, 1_500, "energy:x#earn", new Date())));
    expect(results.filter((r) => r.status === "credited")).toHaveLength(1);
    expect(await balance(u)).toBe(1_500);
    expect(results.find((r) => r.status === "credited")).toMatchObject({ marker: { balanceAfterPaise: 1_500 } });
  });

  it("drops a settled marker older than 30 days when the next one is written, but never an unsettled one", async () => {
    const u = await newUser();
    await fund(u, 10_000);
    const ws = walletService();
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    await ws.debitEnergyOnce(u, 1_000, "energy:settled", new Date());
    await ws.debitEnergyOnce(u, 1_000, "energy:unsettled", new Date());
    await Wallet.updateOne({ userId: u }, { $set: { "energyMarkers.$[].at": old } });
    await ws.settleEnergyMarker(u, "energy:settled");
    await ws.debitEnergyOnce(u, 1_000, "energy:new", new Date());
    expect((await markersOf(u)).sort()).toEqual(["energy:new", "energy:unsettled"]);
    expect(await balance(u)).toBe(7_000);
    // The unsettled one still answers "already", and takes nothing.
    expect(await ws.debitEnergyOnce(u, 1_000, "energy:unsettled", new Date())).toMatchObject({ status: "already" });
    expect(await balance(u)).toBe(7_000);
  });

  it("a history line alone is not proof: only the marker is", async () => {
    const u = await newUser();
    await fund(u, 5_000);
    const ws = walletService();
    expect(await ws.energyDebitExists(u, "energy:line-only")).toBe(false);
    await WalletTransaction.create({ userId: u, type: "booking", direction: "debit", amountPaise: 1_000, balanceAfterPaise: 4_000, note: "x", requestKey: "energy:line-only#debit" });
    expect(await ws.energyDebitExists(u, "energy:line-only")).toBe(false);
    await ws.debitEnergyOnce(u, 1_000, "energy:line-only", new Date());
    expect(await ws.energyDebitExists(u, "energy:line-only")).toBe(true);
  });

  it("writes each history line once, and says which one it is when asked again", async () => {
    const u = await newUser();
    await fund(u, 5_000);
    const ws = walletService();
    const taken = await ws.debitEnergyOnce(u, 1_000, "energy:h", new Date());
    if (taken.status !== "debited") throw new Error("expected a debit");
    const a = await ws.recordEnergyDebit(u, taken.marker, "energy:h", "Energy");
    const b = await ws.recordEnergyDebit(u, taken.marker, "energy:h", "Energy");
    expect(b).toBe(a);
    expect(await WalletTransaction.countDocuments({ userId: u, requestKey: "energy:h#debit" })).toBe(1);
    expect((await WalletTransaction.findOne({ userId: u, requestKey: "energy:h#debit" }))?.balanceAfterPaise).toBe(4_000);
  });
});

/* ====================================================================== commission: resuming from the record */

describe("commission: a retry is decided from the record, not from 'already processed'", () => {
  const service = new CommissionService(new SubscriptionRepository());
  const session = async (percent?: number) => {
    const { account: owner } = await signedIn({ role: "owner" });
    if (percent) await putOnCommission(owner.id, percent);
    const { account: driver } = await signedIn();
    return {
      _id: new (await import("mongoose")).default.Types.ObjectId(),
      ownerId: new (await import("mongoose")).default.Types.ObjectId(owner.id),
      stationId: new (await import("mongoose")).default.Types.ObjectId(),
      userId: new (await import("mongoose")).default.Types.ObjectId(driver.id),
      sessionKind: "walk_in" as const,
    };
  };

  it("makes the record once, and a repeat returns the same record and net (where split() would say 'already processed' and no amount)", async () => {
    const s = await session(10);
    const first = await service.decideFor(s, 12_000);
    expect([first.netPaise, first.record?.commissionPaise, first.record?.sessionKind, first.record?.settlement]).toEqual([10_800, 1_200, "walk_in", "pending_owner_credit"]);
    const again = await service.decideFor(s, 12_000);
    expect(again.netPaise).toBe(10_800);
    expect(again.record?._id.toString()).toBe(first.record?._id.toString());
    expect(await CommissionTransaction.countDocuments({ bookingId: s._id })).toBe(1);
    expect(await service.split(s, 12_000)).toMatchObject({ alreadyProcessed: true, netPaise: 0 }); // the old answer, which is no proof of anything
  });

  it("with no commission plan, there is no record and the whole amount is the net, every time", async () => {
    const s = await session();
    expect(await service.decideFor(s, 5_000)).toEqual({ netPaise: 5_000, record: null });
    expect(await service.decideFor(s, 5_000)).toEqual({ netPaise: 5_000, record: null });
    expect(await CommissionTransaction.countDocuments({ bookingId: s._id })).toBe(0);
  });

  it("refuses a record whose gross amount is not the one being paid out", async () => {
    const s = await session(10);
    await service.decideFor(s, 12_000);
    await expect(service.decideFor(s, 9_000)).rejects.toThrow(/12000 paise, not 9000/);
  });

  it("two workers deciding at once end with one record and the same net", async () => {
    const s = await session(10);
    const both = await Promise.all([service.decideFor(s, 12_000), service.decideFor(s, 12_000), service.decideFor(s, 12_000)]);
    expect(new Set(both.map((d) => d.netPaise))).toEqual(new Set([10_800]));
    expect(await CommissionTransaction.countDocuments({ bookingId: s._id })).toBe(1);
  });
});

/* ====================================================================== indexes */

describe("the sweep indexes", () => {
  const partial = async (model: { collection: { indexes(): Promise<{ key: Record<string, unknown>; name?: string; partialFilterExpression?: unknown }[]> } }) =>
    (await model.collection.indexes()).filter((i) => i.partialFilterExpression && ("payment.state" in i.key || "payout.nextAttemptAt" in i.key || "payout.settleMarkers" in i.key));

  it("exist on bookings and walk-ins, are partial, and are reported present", async () => {
    expect(await ensureEnergyPaymentIndexes()).toEqual([]);
    for (const model of [Booking, WalkIn]) {
      const found = await partial(model);
      expect(found.map((i) => [JSON.stringify(i.key), JSON.stringify(i.partialFilterExpression)]).sort()).toEqual(
        ENERGY_PAYMENT_INDEXES.map((i) => [JSON.stringify(i.key), JSON.stringify(i.partial)]).sort(),
      );
    }
  });

  it("survive Booking.syncIndexes(), which the server runs at every start and which drops what the schema does not declare", async () => {
    await Booking.syncIndexes();
    expect(await ensureEnergyPaymentIndexes()).toEqual([]);
    expect(await partial(Booking)).toHaveLength(ENERGY_PAYMENT_INDEXES.length);
  });

  it("are additive: every index that was there before is still there afterwards", async () => {
    const before = (await Booking.collection.indexes()).map((i) => i.name).sort();
    await ensureEnergyPaymentIndexes();
    const after = (await Booking.collection.indexes()).map((i) => i.name);
    for (const name of before) expect(after).toContain(name);
  });
});

/* ====================================================================== marker pruning versus unresolved payments */

describe("marker pruning cannot make an unresolved payment debit or credit twice", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const age = (userId: string, key: string, days: number) => Wallet.updateOne({ userId, "energyMarkers.key": key }, { $set: { "energyMarkers.$.at": new Date(Date.now() - days * DAY) } });
  const markerAt = async (userId: string, key: string) => ((await Wallet.findOne({ userId }).select("+energyMarkers").lean())?.energyMarkers ?? []).find((m) => m.key === key);

  for (const kind of KINDS) {
    for (const route of ["the driver retrying", "the reconciler"] as const) {
      it(`${kind}: claim, debit and marker written, crash before the history line, marker aged 40 days, another marker written (the prune), then ${route}: one debit`, async () => {
        const w = await awaiting(kind);
        const key = energyKey(w.id);
        // 1-3. The claim succeeds, the wallet debit and its marker are written atomically, and the process dies before the history line.
        await expect(makeEngine({ crashAfter: "debited" }).engine.pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
        expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${key}#debit` })).toBe(0);
        expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
        // 4. Thirty-plus days pass, and the next marker written to that wallet is what would prune it.
        await age(w.driverId, key, 40);
        const other = await new WalletRepository().debitEnergyOnce(w.driverId, 100, `energy:unrelated-${w.id}`, new Date());
        expect(other.status).toBe("debited");
        expect(await markerAt(w.driverId, key)).toMatchObject({ key, amountPaise: DUE }); // still there: the payment is unresolved
        w.driverBefore -= 100; // that unrelated debit is not part of this payment
        // 5. Recovery, with a clock past the lease.
        const { engine } = makeEngine({ later: 40 * DAY });
        if (route === "the driver retrying") await engine.pay(kind, w.driverId, w.id);
        else expect(await engine.sweep()).toMatchObject({ resumed: 1, failed: 0 });
        await expectPaidOnce(w);
        expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${key}#debit` })).toBe(1);
      });
    }

    it(`${kind}: once the payment is fully finished its marker is settled, and only then can a later write drop it`, async () => {
      const w = await awaiting(kind);
      const key = energyKey(w.id);
      await makeEngine().engine.pay(kind, w.driverId, w.id);
      expect((await markerAt(w.driverId, key))?.settled).toBe(true);
      expect((await markerAt(w.ownerId, `${key}#earn`))?.settled).toBe(true);
      await age(w.driverId, key, 40);
      await new WalletRepository().debitEnergyOnce(w.driverId, 100, `energy:later-${w.id}`, new Date());
      expect(await markerAt(w.driverId, key)).toBeUndefined();
    });

    it(`${kind}: an owner's credit marker is kept while the payout is pending, so a retry after the prune does not credit twice`, async () => {
      const w = await awaiting(kind);
      await putOnCommission(w.ownerId, 10);
      const key = energyKey(w.id);
      await makeEngine({ crashAfter: "owner_credited" }).engine.pay(kind, w.driverId, w.id); // paid; the payout died right after the credit
      const net = w.gross - commissionOn(w.gross, 10);
      expect(await balance(w.ownerId)).toBe(w.ownerBefore + net);
      expect((await markerAt(w.ownerId, `${key}#earn`))?.settled).toBeUndefined();
      await age(w.ownerId, `${key}#earn`, 40);
      expect((await new WalletRepository().creditEnergyOnce(w.ownerId, 100, `energy:unrelated-${w.id}#earn`, new Date())).status).toBe("credited");
      expect(await markerAt(w.ownerId, `${key}#earn`)).toMatchObject({ amountPaise: net }); // not pruned
      w.ownerBefore += 100;
      expect(await makeEngine({ later: 40 * DAY }).engine.sweep()).toMatchObject({ payouts: 1, failed: 0 });
      await expectPaidOnce(w, 10);
    });
  }
});

/* ====================================================================== the window between "payout done" and "markers settled" */

describe("markers are settled only after the payout is durably done", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const age = (userId: string, key: string) => Wallet.updateOne({ userId, "energyMarkers.key": key }, { $set: { "energyMarkers.$.at": new Date(Date.now() - 40 * DAY) } });
  const markerAt = async (userId: string, key: string) => ((await Wallet.findOne({ userId }).select("+energyMarkers").lean())?.energyMarkers ?? []).find((m) => m.key === key);
  /** Ages both markers past 30 days, then writes another marker to each wallet, which is when pruning runs. Returns the unrelated amounts. */
  async function agePruneBoth(w: World) {
    const key = energyKey(w.id);
    await age(w.driverId, key);
    await age(w.ownerId, `${key}#earn`);
    expect((await new WalletRepository().creditEnergyOnce(w.ownerId, 100, `energy:unrelated-${w.id}#earn`, new Date())).status).toBe("credited");
    expect((await new WalletRepository().debitEnergyOnce(w.driverId, 100, `energy:unrelated-${w.id}`, new Date())).status).toBe("debited");
    w.ownerBefore += 100;
    w.driverBefore -= 100;
  }

  for (const kind of KINDS) {
    for (const percent of [undefined, 10] as const) {
      const label = `${kind}, ${percent ? `${percent}% commission` : "no commission"}`;

      it(`${label}: crash after the payout is done, before the markers are settled: markers aged 40 days and a prune cannot drop them, and the sweep settles them without paying anyone again`, async () => {
        const w = await awaiting(kind);
        if (percent) await putOnCommission(w.ownerId, percent);
        const key = energyKey(w.id);
        await makeEngine({ crashAfter: "payout_done" }).engine.pay(kind, w.driverId, w.id);
        const s = await sessionOf(w);
        expect([s.payout?.state, s.payout?.settleMarkers]).toEqual(["done", true]);
        expect((await markerAt(w.driverId, key))?.settled).toBeUndefined();
        expect((await markerAt(w.ownerId, `${key}#earn`))?.settled).toBeUndefined();

        await agePruneBoth(w);
        expect(await markerAt(w.driverId, key)).toBeDefined();
        expect(await markerAt(w.ownerId, `${key}#earn`)).toBeDefined();

        const { engine } = makeEngine({ later: 40 * DAY });
        await engine.sweep();
        expect([(await markerAt(w.driverId, key))?.settled, (await markerAt(w.ownerId, `${key}#earn`))?.settled]).toEqual([true, true]);
        expect((await sessionOf(w)).payout?.settleMarkers).toBeUndefined();
        await expectPaidOnce(w, percent);
        // Now that they are settled and old, the next write drops them, and nothing can pay anyone again.
        await new WalletRepository().creditEnergyOnce(w.ownerId, 100, `energy:more-${w.id}#earn`, new Date());
        await new WalletRepository().debitEnergyOnce(w.driverId, 100, `energy:more-${w.id}`, new Date());
        w.ownerBefore += 100;
        w.driverBefore -= 100;
        expect([await markerAt(w.driverId, key), await markerAt(w.ownerId, `${key}#earn`)]).toEqual([undefined, undefined]);
        expect(await engine.sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
        await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 });
        // (The markers are gone now, as intended, so only the balances and history lines are checked.)
        const net = w.gross - commissionOn(w.gross, percent);
        expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
        expect(await balance(w.ownerId)).toBe(w.ownerBefore + net);
        expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${energyKey(w.id)}#debit` })).toBe(1);
        expect(await WalletTransaction.countDocuments({ userId: w.ownerId, requestKey: `${energyKey(w.id)}#earn` })).toBe(net > 0 ? 1 : 0);
      });

      it(`${label}: crash after the commission is settled, before the payout is done (the old window): markers pruned-proof, and the sweep credits nothing a second time`, async () => {
        const w = await awaiting(kind);
        if (percent) await putOnCommission(w.ownerId, percent);
        const key = energyKey(w.id);
        await makeEngine({ crashAfter: "commission_settled" }).engine.pay(kind, w.driverId, w.id);
        expect((await sessionOf(w)).payout?.state).toBe("pending");
        expect((await markerAt(w.ownerId, `${key}#earn`))?.settled).toBeUndefined(); // nothing settles a marker while the payout is pending
        await agePruneBoth(w);
        expect(await markerAt(w.ownerId, `${key}#earn`)).toBeDefined();
        expect(await makeEngine({ later: 40 * DAY }).engine.sweep()).toMatchObject({ payouts: 1, failed: 0 });
        await expectPaidOnce(w, percent);
      });

      it(`${label}: the driver is never debited again in that window, by a retry or by the sweep`, async () => {
        const w = await awaiting(kind);
        if (percent) await putOnCommission(w.ownerId, percent);
        await makeEngine({ crashAfter: "payout_done" }).engine.pay(kind, w.driverId, w.id);
        await agePruneBoth(w);
        const { engine } = makeEngine({ later: 40 * DAY });
        await expect(engine.pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 }); // completed: nothing to claim
        await engine.sweep();
        expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
        expect(await WalletTransaction.countDocuments({ userId: w.driverId, requestKey: `${energyKey(w.id)}#debit` })).toBe(1);
        await expectPaidOnce(w, percent);
      });
    }
  }
});
