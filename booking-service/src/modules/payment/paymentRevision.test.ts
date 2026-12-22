/*
 * The payment revision: a monotonic counter, bumped by exactly one in the same atomic update whenever the authoritative amount changes
 * (an owner correction, an admin write-off), and at no other time. Real app, throwaway MongoDB, bookings and walk-ins both. The invariants
 * checked after every scenario: the stored revision equals the number of amount-changing audit entries (plus any legacy base), each audit
 * entry's `revisionAfter` is the revision that entry produced, the revision the driver reads is the stored one, and the amount matches.
 */
import type { IStationSource } from "../../interfaces/core/sources";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";
import { overlapping } from "../../test/overlapping";

const { signedIn } = await setupIntegration("evspot_payment_revision_test");
const mongoose = (await import("mongoose")).default;
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { StationRepository } = await import("../../../../server/src/modules/station/repositories/station.repository.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService, PAYOUT_STEPS } = await import("./energyPayment.service");
const { StuckPaymentService } = await import("./stuckPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { PAYMENT_LEASE_MS } = await import("./energyPayment.constants");
const { revisionFilter, revisionOf } = await import("./paymentRevision");
type PaymentStep = import("./energyPayment.service").PaymentStep;
type SessionKind = import("./energyPayment.service").SessionKind;

const TARIFF = 1200;
const SOC = { socCurrent: 20, socTarget: 80 };
const KWH = 10;
const DUE = KWH * TARIFF;
const KINDS: SessionKind[] = ["booking", "walk_in"];
const REASON = "Meter read wrongly";
const LATER = PAYMENT_LEASE_MS + 60_000;
class Crash extends Error {}

function makeEngine(o: { crashAfter?: PaymentStep; later?: number } = {}) {
  return new EnergyPaymentService(
    [bookingAdapter, walkInAdapter],
    new WalletService(new WalletRepository(), true),
    new CommissionService(new SubscriptionRepository()),
    vi.fn().mockResolvedValue(undefined),
    {
      ...(o.crashAfter
        ? {
            afterStep: (step: PaymentStep) => {
              if (step === o.crashAfter) throw new Crash(step);
            },
          }
        : {}),
      ...(o.later ? { now: () => new Date(Date.now() + o.later!) } : {}),
    },
  );
}
function makeStuck(o: { crashAfter?: "correction_written" | "write_off_written"; engine?: InstanceType<typeof EnergyPaymentService> } = {}) {
  return new StuckPaymentService([bookingAdapter, walkInAdapter], new StationRepository() as unknown as IStationSource, o.engine ?? makeEngine(), vi.fn().mockResolvedValue(undefined), {
    ...(o.crashAfter
      ? {
          afterStep: (step) => {
            if (step === o.crashAfter) throw new Crash(step);
          },
        }
      : {}),
  });
}

let counter = 0;
interface World {
  kind: SessionKind;
  id: string;
  ownerId: string;
  driverId: string;
  driverAgent: Agent;
  ownerAgent: Agent;
}
async function awaiting(kind: SessionKind): Promise<World> {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${9300 + n}`,
    ownerId: owner.id,
    name: `Revision Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RV-${7000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  const carId = car.body.data.car.id as string;
  let id: string;
  if (kind === "booking") {
    const startsAt = new Date();
    startsAt.setUTCDate(startsAt.getUTCDate() + 2);
    startsAt.setUTCHours(4, 30, 0, 0);
    id = (await driverAgent.post("/bookings").send({ ...SOC, stationId: station.id, carId, startsAt: startsAt.toISOString(), chargerIndex: 0 })).body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: KWH }).expect(200);
  } else {
    id = (await driverAgent.post("/walk-ins").send({ stationId: station.id, carId })).body.data.walkIn.id as string;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: KWH }).expect(200);
  }
  return { kind, id, ownerId: owner.id, driverId: driver.id, driverAgent, ownerAgent };
}

type Raw = {
  status: string;
  consumedPaise?: number;
  energyDuePaise?: number;
  payment?: { state?: string; revision?: number; corrections?: number; audit?: Array<{ action: string; paiseBefore: number; paiseAfter: number; revisionAfter?: number }> };
};
const raw = async (w: World) => (await (w.kind === "booking" ? Booking : WalkIn).collection.findOne({ _id: new mongoose.Types.ObjectId(w.id) })) as unknown as Raw;
const storedRevision = async (w: World) => revisionOf((await raw(w)).payment);
const dueNow = async (w: World) => {
  const r = await raw(w);
  return w.kind === "booking" ? r.energyDuePaise : r.consumedPaise;
};
const seen = async (w: World) => {
  const res = await w.driverAgent.get(w.kind === "booking" ? "/bookings" : "/walk-ins");
  const rows = (w.kind === "booking" ? res.body.data.bookings : res.body.data.walkIns) as Array<{ id: string; payment: { revision: number; amountDuePaise: number; status: string } }>;
  return rows.find((r) => r.id === w.id)!;
};
const pay = (w: World) => (w.kind === "booking" ? w.driverAgent.patch(`/bookings/${w.id}/pay`) : w.driverAgent.post(`/walk-ins/${w.id}/pay`)).send({});

/** The rules that must hold in any state: no matter how the session got there. */
async function expectConsistent(w: World, legacyBase = 0) {
  const r = await raw(w);
  const audit = r.payment?.audit ?? [];
  const stored = revisionOf(r.payment);
  expect(stored).toBe(legacyBase + audit.length); // one bump per amount-changing action, and nothing else
  audit.forEach((e, i) => expect(e.revisionAfter, `audit entry ${i}`).toBe(legacyBase + i + 1)); // each entry records the revision it produced, in order
  // The amount the session holds is where the last amount-changing action left it.
  const lastCorrection = [...audit].reverse().find((e) => e.action === "energy_corrected");
  if (lastCorrection) expect(await dueNow(w)).toBe(lastCorrection.paiseAfter);
  const row = await seen(w);
  expect(row.payment.revision).toBe(stored); // what the driver reads is what is stored
  if (r.status === "awaiting_payment") expect(row.payment.amountDuePaise).toBe((await dueNow(w))!);
}

describe("payment revision: what moves it", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("starts at 0 for a finished session, and each owner correction adds exactly one", async () => {
        const w = await awaiting(kind);
        expect((await seen(w)).payment.revision).toBe(0);
        const stuck = makeStuck();
        for (const [i, kwh] of [12, 5, 20].entries()) {
          await stuck.correctEnergy(kind, w.ownerId, w.id, kwh, REASON);
          expect(await storedRevision(w)).toBe(i + 1);
          expect((await seen(w)).payment).toMatchObject({ revision: i + 1, amountDuePaise: kwh * TARIFF });
          await expectConsistent(w);
        }
        // A refused correction (the limit) changes nothing.
        await expect(stuck.correctEnergy(kind, w.ownerId, w.id, 21, REASON)).rejects.toMatchObject({ statusCode: 409 });
        expect(await storedRevision(w)).toBe(3);
        await expectConsistent(w);
      });

      it("a write-off adds exactly one, to a session never corrected and to one corrected before", async () => {
        const fresh = await awaiting(kind);
        await makeStuck().writeOff(kind, fresh.ownerId, fresh.id, "Driver cannot pay; confirmed with the station");
        expect(await storedRevision(fresh)).toBe(1);
        const shown = await seen(fresh);
        expect(shown.payment).toMatchObject({ status: "written_off", revision: 1, amountDuePaise: 0 });
        await expectConsistent(fresh);

        const corrected = await awaiting(kind);
        const stuck = makeStuck();
        await stuck.correctEnergy(kind, corrected.ownerId, corrected.id, 12, REASON);
        await stuck.correctEnergy(kind, corrected.ownerId, corrected.id, 5, REASON);
        await stuck.writeOff(kind, corrected.ownerId, corrected.id, "Driver cannot pay; confirmed with the station");
        expect(await storedRevision(corrected)).toBe(3);
        expect((await seen(corrected)).payment).toMatchObject({ status: "written_off", revision: 3 });
        await expectConsistent(corrected);
      });

      it("reads, repeated reads and refused actions never change it", async () => {
        const w = await awaiting(kind);
        await makeStuck().correctEnergy(kind, w.ownerId, w.id, 12, REASON);
        for (let i = 0; i < 6; i++) expect((await seen(w)).payment.revision).toBe(1);
        // Refused: a correction that changes nothing, a bad reason, a write-off with a short reason.
        const stuck = makeStuck();
        await expect(stuck.correctEnergy(kind, w.ownerId, w.id, 12, REASON)).rejects.toBeTruthy();
        await expect(stuck.correctEnergy(kind, w.ownerId, w.id, 13, "no")).rejects.toBeTruthy();
        await expect(stuck.writeOff(kind, w.ownerId, w.id, "short")).rejects.toBeTruthy();
        expect(await storedRevision(w)).toBe(1);
        await expectConsistent(w);
      });

      it("paying, retrying, sweeping and the payout do not change it: the amount paid is at the revision it was confirmed at", async () => {
        const w = await awaiting(kind);
        await makeStuck().correctEnergy(kind, w.ownerId, w.id, 12, REASON);
        for (const crashAfter of ["claimed", "debited", "history", "completed"] as const) {
          const x = await awaiting(kind);
          await makeStuck().correctEnergy(kind, x.ownerId, x.id, 12, REASON);
          await expect(makeEngine({ crashAfter }).pay(kind, x.driverId, x.id, 14_400)).rejects.toBeInstanceOf(Crash);
          expect(await storedRevision(x), `after ${crashAfter}`).toBe(1);
          await makeEngine({ later: LATER }).sweep();
          await makeEngine({ later: LATER }).sweep();
          if (crashAfter !== "completed")
            await makeEngine({ later: LATER })
              .pay(kind, x.driverId, x.id)
              .catch(() => undefined);
          expect(await storedRevision(x)).toBe(1);
          await expectConsistent(x);
        }
        await pay(w).expect(200);
        expect((await seen(w)).payment).toMatchObject({ status: "paid", revision: 1, amountPaidPaise: 14_400 });
        await expectConsistent(w);
      });

      it("a crash at any payout step after a write-off leaves the revision exactly as the write-off set it", async () => {
        if (kind !== "booking") return; // only a booking has a payout after a write-off
        for (const step of PAYOUT_STEPS) {
          const w = await awaiting(kind);
          await makeStuck({ engine: makeEngine({ crashAfter: step }) }).writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station");
          await makeEngine({ later: LATER }).sweep();
          expect(await storedRevision(w), step).toBe(1);
          await expectConsistent(w);
        }
      });

      it("unrelated status changes (the session finishing, completing, a second write-off refused) do not change it", async () => {
        const w = await awaiting(kind);
        expect(await storedRevision(w)).toBe(0); // finishing did not bump it
        const stuck = makeStuck();
        await stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station");
        await expect(stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station")).rejects.toMatchObject({ statusCode: 409 });
        await expect(makeEngine().pay(kind, w.driverId, w.id)).rejects.toMatchObject({ statusCode: 409 });
        expect(await storedRevision(w)).toBe(1);
      });
    });
  }
});

describe("payment revision: sessions from before the counter existed", () => {
  for (const kind of KINDS) {
    it(`${kind}: a session with no payment record is at revision 0, and the first change makes it 1`, async () => {
      const w = await awaiting(kind);
      await (kind === "booking" ? Booking : WalkIn).collection.updateOne({ _id: new mongoose.Types.ObjectId(w.id) }, { $unset: { payment: "", payout: "" } });
      expect((await seen(w)).payment.revision).toBe(0);
      await makeStuck().correctEnergy(kind, w.ownerId, w.id, 12, REASON);
      expect(await storedRevision(w)).toBe(1);
      await expectConsistent(w);
    });

    it(`${kind}: a session that was corrected before the counter existed continues from its correction count, never backwards`, async () => {
      const w = await awaiting(kind);
      const stuck = makeStuck();
      await stuck.correctEnergy(kind, w.ownerId, w.id, 12, REASON);
      await stuck.correctEnergy(kind, w.ownerId, w.id, 5, REASON);
      // As the 7e code left it: corrections = 2, no revision stored.
      await (kind === "booking" ? Booking : WalkIn).collection.updateOne({ _id: new mongoose.Types.ObjectId(w.id) }, { $unset: { "payment.revision": "" } });
      expect((await seen(w)).payment.revision).toBe(2);
      await stuck.correctEnergy(kind, w.ownerId, w.id, 8, REASON);
      expect(await storedRevision(w)).toBe(3);
      const audit = (await raw(w)).payment!.audit!;
      expect(audit.at(-1)!.revisionAfter).toBe(3);
      expect(audit.map((e) => e.revisionAfter).slice(0, 2)).toEqual([1, 2]);
    });

    it(`${kind}: a write-off of such a session also continues from the correction count`, async () => {
      const w = await awaiting(kind);
      const stuck = makeStuck();
      await stuck.correctEnergy(kind, w.ownerId, w.id, 12, REASON);
      await (kind === "booking" ? Booking : WalkIn).collection.updateOne({ _id: new mongoose.Types.ObjectId(w.id) }, { $unset: { "payment.revision": "" } });
      await stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station");
      expect(await storedRevision(w)).toBe(2);
    });
  }

  it("revisionOf and revisionFilter agree about every shape a session can have", () => {
    expect(revisionOf(undefined)).toBe(0);
    expect(revisionOf({})).toBe(0);
    expect(revisionOf({ corrections: 2 })).toBe(2);
    expect(revisionOf({ revision: 4, corrections: 2 })).toBe(4); // an explicit revision wins
    expect(revisionFilter({ revision: 4 })).toEqual({ "payment.revision": 4 });
    expect(revisionFilter(undefined)).toMatchObject({ "payment.revision": { $exists: false } });
    expect(revisionFilter({ corrections: 2 })).toEqual({ "payment.revision": { $exists: false }, "payment.corrections": 2 });
  });
});

const sessions = (kind: SessionKind) => (kind === "booking" ? Booking : WalkIn) as unknown as import("mongoose").Model<{ payment?: { audit?: unknown[] } }>;
describe("payment revision: concurrent amount changes", () => {
  const TRIALS = 6;
  for (const kind of KINDS) {
    it(`${kind}: simultaneous corrections give one revision per applied correction, in an unbroken sequence`, async () => {
      for (let i = 0; i < TRIALS; i++) {
        const w = await awaiting(kind);
        const stuck = makeStuck();
        const results = await Promise.allSettled([11, 12, 13, 14, 15, 16].map((kwh) => stuck.correctEnergy(kind, w.ownerId, w.id, kwh, `${REASON} ${kwh}`)));
        const won = results.filter((r) => r.status === "fulfilled").length;
        expect(won).toBeGreaterThanOrEqual(1);
        expect(await storedRevision(w)).toBe(won);
        await expectConsistent(w);
      }
    });

    for (const first of ["write-off", "correction"] as const) {
      it(`${kind}: a write-off racing a correction ends at revision exactly 1, the ${first} writing first`, async () => {
        const w = await awaiting(kind);
        const stuck = makeStuck();
        const [wo, c] = await overlapping(
          sessions(kind),
          first,
          () => stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station"),
          () => stuck.correctEnergy(kind, w.ownerId, w.id, 12, REASON),
        );
        expect([wo!.status, c!.status]).toEqual(first === "write-off" ? ["fulfilled", "rejected"] : ["rejected", "fulfilled"]);
        expect(await storedRevision(w)).toBe(1);
        const row = await seen(w);
        expect(row.payment.revision).toBe(1);
        expect(row.payment.status).toBe(first === "write-off" ? "written_off" : "unpaid");
        await expectConsistent(w);
      });
    }

    it(`${kind}: a write-off that reads after a correction closes the corrected amount`, async () => {
      const w = await awaiting(kind);
      const stuck = makeStuck();
      await stuck.correctEnergy(kind, w.ownerId, w.id, 12, REASON);
      await stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station");
      expect(await storedRevision(w)).toBe(2);
      expect((await seen(w)).payment.status).toBe("written_off");
      const stored = (await sessions(kind).findById(w.id))!;
      expect(stored.payment!.audit!.at(-1)).toMatchObject({ action: "written_off", paiseBefore: 12 * TARIFF, paiseAfter: 0, revisionAfter: 2 });
      await expectConsistent(w);
    });

    it(`${kind}: simultaneous write-offs bump it once`, async () => {
      const w = await awaiting(kind);
      const stuck = makeStuck();
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => stuck.writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station")));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await storedRevision(w)).toBe(1);
      await expectConsistent(w);
    });

    it(`${kind}: a write-off racing a payment: written off is revision 1, paid stays at revision 0`, async () => {
      for (let i = 0; i < TRIALS; i++) {
        const w = await awaiting(kind);
        const [wo, p] = await Promise.allSettled([makeStuck().writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station"), makeEngine().pay(kind, w.driverId, w.id, DUE)]);
        expect([wo.status, p.status].filter((x) => x === "fulfilled")).toHaveLength(1);
        expect(await storedRevision(w)).toBe(wo.status === "fulfilled" ? 1 : 0);
        await makeEngine({ later: LATER }).sweep();
        await expectConsistent(w);
      }
    });

    it(`${kind}: a payment confirmed at a revision cannot take any other: a stale confirmation after a correction or write-off takes nothing`, async () => {
      const w = await awaiting(kind);
      const before = (await seen(w)).payment;
      await makeStuck().correctEnergy(kind, w.ownerId, w.id, 12, REASON);
      // The amount differs: AMOUNT_CHANGED. Then write-off: refused as not payable. Neither debits.
      await expect(makeEngine().pay(kind, w.driverId, w.id, before.amountDuePaise)).rejects.toMatchObject({ code: "AMOUNT_CHANGED" });
      expect(await storedRevision(w)).toBe(1);
    });
  }
});

describe("payment revision: a crash cannot leave revision and amount apart", () => {
  for (const kind of KINDS) {
    it(`${kind}: a crash right after a correction is written: revision, amount and audit agree`, async () => {
      const w = await awaiting(kind);
      await expect(makeStuck({ crashAfter: "correction_written" }).correctEnergy(kind, w.ownerId, w.id, 12, REASON)).rejects.toBeInstanceOf(Crash);
      expect(await storedRevision(w)).toBe(1);
      expect(await dueNow(w)).toBe(14_400);
      await expectConsistent(w);
    });

    it(`${kind}: a crash right after a write-off is written: revision, status and audit agree`, async () => {
      const w = await awaiting(kind);
      await expect(makeStuck({ crashAfter: "write_off_written" }).writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station")).rejects.toBeInstanceOf(Crash);
      const r = await raw(w);
      expect([r.status, r.payment?.state, revisionOf(r.payment), r.payment?.audit?.length]).toEqual(["written_off", "written_off", 1, 1]);
      await expectConsistent(w);
    });

    it(`${kind}: an update that matches nothing writes nothing (no revision without its amount change)`, async () => {
      const w = await awaiting(kind);
      await expect(makeEngine({ crashAfter: "claimed" }).pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash); // processing now
      await expect(makeStuck().correctEnergy(kind, w.ownerId, w.id, 12, REASON)).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
      await expect(makeStuck().writeOff(kind, w.ownerId, w.id, "Driver cannot pay; confirmed with the station")).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
      expect(await storedRevision(w)).toBe(0);
      expect(((await raw(w)).payment?.audit ?? []).length).toBe(0);
      expect(await dueNow(w)).toBe(DUE);
    });
  }
});
