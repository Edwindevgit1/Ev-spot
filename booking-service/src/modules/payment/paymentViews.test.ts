/*
 * (setup shared with the payment revision tests) The payment revision: a monotonic counter, bumped by exactly one in the same atomic update whenever the authoritative amount changes
 * (an owner correction, an admin write-off), and at no other time. Real app, throwaway MongoDB, bookings and walk-ins both. The invariants
 * checked after every scenario: the stored revision equals the number of amount-changing audit entries (plus any legacy base), each audit
 * entry's `revisionAfter` is the revision that entry produced, the revision the driver reads is the stored one, and the amount matches.
 */
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { setupIntegration, type Agent } from "../../test/integration";

const { app, signedIn } = await setupIntegration("evspot_payment_views_test");
const mongoose = (await import("mongoose")).default;
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { revisionOf } = await import("./paymentRevision");
type PaymentStep = import("./energyPayment.service").PaymentStep;
type SessionKind = import("./energyPayment.service").SessionKind;

const TARIFF = 1200;
const SOC = { socCurrent: 20, socTarget: 80 };
const KWH = 10;
const DUE = KWH * TARIFF;
const KINDS: SessionKind[] = ["booking", "walk_in"];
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
    code: `EVS-${9700 + n}`,
    ownerId: owner.id,
    name: `Views Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-PV-${7000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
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
// Without the mark for the server's copy: MirrorSync clears it when it has sent the record, which is not a change to it.
const raw = async (w: World) =>
  (await (w.kind === "booking" ? Booking : WalkIn).collection.findOne({ _id: new mongoose.Types.ObjectId(w.id) }, { projection: { mirrorPending: 0 } })) as unknown as Raw;
const storedRevision = async (w: World) => revisionOf((await raw(w)).payment);
const dueNow = async (w: World) => {
  const r = await raw(w);
  return w.kind === "booking" ? r.energyDuePaise : r.consumedPaise;
};
const pay = (w: World) => (w.kind === "booking" ? w.driverAgent.patch(`/bookings/${w.id}/pay`) : w.driverAgent.post(`/walk-ins/${w.id}/pay`)).send({});

const adminAgent = async () => (await signedIn({ role: "admin" })).agent;
const ownerUrl = (w: World) => (w.kind === "booking" ? `/owner/bookings/${w.id}` : `/owner/walk-ins/${w.id}`);
const previewUrl = (w: World, kwh: number | string) => `${ownerUrl(w)}/energy-correction/preview?consumedKwh=${kwh}`;
const correctUrl = (w: World) => `${ownerUrl(w)}/energy-correction`;
const writeOffUrl = (w: World) => (w.kind === "booking" ? `/admin/bookings/${w.id}/write-off` : `/admin/walk-ins/${w.id}/write-off`);
const detail = async (w: World) => {
  const res = await w.ownerAgent.get(ownerUrl(w)).expect(200);
  return (w.kind === "booking" ? res.body.data.booking : res.body.data.walkIn) as { energyCorrection: Record<string, unknown> & { history: Array<Record<string, unknown>> } };
};
const REASON_ADMIN = "Driver cannot pay; confirmed with the station";
/** Field names that must never reach an owner or an admin. */
const INTERNAL = /claimToken|claimedAt|"gen"|idempotency|"key"|marker|energyMarkers|payout|actorId|"audit"|walletTransaction|passwordHash|"email"/i;

describe("owner: the server decides whether the energy can be corrected, and shows the history", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("awaiting payment: canCorrect, with the current energy and amount, nothing used yet", async () => {
        const w = await awaiting(kind);
        expect((await detail(w)).energyCorrection).toEqual({ canCorrect: true, used: 0, max: 3, currentKwh: KWH, currentPaise: DUE, history: [] });
      });

      it("each correction adds a history entry with the owner's reason, the energy and amounts before and after, and a time", async () => {
        const w = await awaiting(kind);
        await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: 12, reason: "Meter read wrongly" }).expect(200);
        const info = (await detail(w)).energyCorrection;
        expect(info).toMatchObject({ canCorrect: true, used: 1, currentKwh: 12, currentPaise: 14_400 });
        expect(info.history).toHaveLength(1);
        expect(info.history[0]).toMatchObject({ by: "owner", action: "energy_corrected", reason: "Meter read wrongly", kwhBefore: 10, kwhAfter: 12, paiseBefore: DUE, paiseAfter: 14_400 });
        expect(Number.isNaN(Date.parse(String(info.history[0]!.at)))).toBe(false);
      });

      it("the third correction is the last: limit_reached, history kept", async () => {
        const w = await awaiting(kind);
        for (const kwh of [11, 12, 13]) await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: kwh, reason: "Re-read the meter" }).expect(200);
        const info = (await detail(w)).energyCorrection;
        expect(info).toMatchObject({ canCorrect: false, blockedReason: "limit_reached", used: 3, max: 3 });
        expect(info.history).toHaveLength(3);
      });

      it("a payment attempt in progress blocks it: payment_in_progress", async () => {
        const w = await awaiting(kind);
        await expect(makeEngine({ crashAfter: "claimed" }).pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
        expect((await detail(w)).energyCorrection).toMatchObject({ canCorrect: false, blockedReason: "payment_in_progress" });
      });

      it("once paid it is not_awaiting_payment, and the corrections made before are still listed", async () => {
        const w = await awaiting(kind);
        await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: 12, reason: "Meter read wrongly" }).expect(200);
        await pay(w).expect(200);
        const info = (await detail(w)).energyCorrection;
        expect(info).toMatchObject({ canCorrect: false, blockedReason: "not_awaiting_payment", used: 1 });
        expect(info).not.toHaveProperty("currentPaise");
        expect(info.history).toHaveLength(1);
      });

      it("an admin write-off appears in the owner's history as EV Spot support, with no reason and no admin identity", async () => {
        const w = await awaiting(kind);
        await (await adminAgent()).patch(writeOffUrl(w)).send({ reason: REASON_ADMIN }).expect(200);
        const info = (await detail(w)).energyCorrection;
        expect(info).toMatchObject({ canCorrect: false, blockedReason: "not_awaiting_payment" });
        expect(info.history).toHaveLength(1);
        expect(info.history[0]).toMatchObject({ by: "support", action: "written_off", paiseBefore: DUE, paiseAfter: 0 });
        expect(info.history[0]).not.toHaveProperty("reason");
        expect(JSON.stringify(info)).not.toContain(REASON_ADMIN);
      });

      it("carries nothing internal", async () => {
        const w = await awaiting(kind);
        await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: 12, reason: "Meter read wrongly" }).expect(200);
        expect(JSON.stringify((await detail(w)).energyCorrection)).not.toMatch(INTERNAL);
      });

      it("another owner can neither see the session, nor price a correction for it, nor correct it", async () => {
        const w = await awaiting(kind);
        const other = (await signedIn({ role: "owner" })).agent;
        expect((await other.get(ownerUrl(w))).status).toBe(404);
        expect((await other.get(previewUrl(w, 12))).status).toBe(404);
        expect((await other.patch(correctUrl(w)).send({ consumedKwh: 12, reason: "Meter read wrongly" })).status).toBe(404);
        expect(await dueNow(w)).toBe(DUE);
      });

      it("a driver and an anonymous caller cannot reach the owner's preview", async () => {
        const w = await awaiting(kind);
        expect((await w.driverAgent.get(previewUrl(w, 12))).status).toBe(403);
        expect((await request(app).get(previewUrl(w, 12))).status).toBe(401);
      });
    });
  }
});

describe("owner: the server prices a correction before it is sent", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      it("returns the current and the proposed energy and amount, and writes nothing", async () => {
        const w = await awaiting(kind);
        const before = await raw(w);
        const res = await w.ownerAgent.get(previewUrl(w, 12)).expect(200);
        expect(res.body.data.preview).toEqual({ currentKwh: 10, currentPaise: DUE, proposedKwh: 12, proposedPaise: 14_400 });
        const after = await raw(w);
        expect(after).toEqual(before);
        expect(await storedRevision(w)).toBe(0);
      });

      it("prices a downward correction too, and rounds the energy as the correction does", async () => {
        const w = await awaiting(kind);
        expect((await w.ownerAgent.get(previewUrl(w, 5)).expect(200)).body.data.preview).toMatchObject({ proposedKwh: 5, proposedPaise: 6000 });
        expect((await w.ownerAgent.get(previewUrl(w, 7.456)).expect(200)).body.data.preview).toMatchObject({ proposedKwh: 7.46 });
      });

      it("the amount previewed is the amount the correction then sets", async () => {
        const w = await awaiting(kind);
        for (const kwh of [12, 8.25, 20]) {
          const previewed = (await w.ownerAgent.get(previewUrl(w, kwh)).expect(200)).body.data.preview.proposedPaise as number;
          await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: kwh, reason: "Meter read wrongly" }).expect(200);
          expect(await dueNow(w)).toBe(previewed);
        }
      });

      it("refuses what the correction would refuse: unchanged, zero, too much, a bad value, the limit, a payment in progress", async () => {
        const w = await awaiting(kind);
        expect((await w.ownerAgent.get(previewUrl(w, 10))).status).toBe(400); // unchanged
        expect((await w.ownerAgent.get(previewUrl(w, 0))).status).toBe(400);
        expect((await w.ownerAgent.get(previewUrl(w, 41))).status).toBe(400); // more than the 40 kWh battery
        expect((await w.ownerAgent.get(previewUrl(w, "abc"))).status).toBe(400);
        expect((await w.ownerAgent.get(`${ownerUrl(w)}/energy-correction/preview`)).status).toBe(400);
        for (const kwh of [11, 12, 13]) await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: kwh, reason: "Re-read the meter" }).expect(200);
        const limit = await w.ownerAgent.get(previewUrl(w, 14));
        expect(limit.status).toBe(409);
        expect(limit.body.error?.code ?? limit.body.code).toBe("CORRECTION_LIMIT_REACHED");
        const busy = await awaiting(kind);
        await expect(makeEngine({ crashAfter: "claimed" }).pay(kind, busy.driverId, busy.id)).rejects.toBeInstanceOf(Crash);
        const inProgress = await busy.ownerAgent.get(previewUrl(busy, 12));
        expect(inProgress.status).toBe(409);
      });

      it("is never a back door to the amount: a completed session cannot be previewed", async () => {
        const w = await awaiting(kind);
        await pay(w).expect(200);
        expect((await w.ownerAgent.get(previewUrl(w, 12))).status).toBe(409);
      });
    });
  }
});

describe("admin: the sessions waiting for payment", () => {
  const list = async () => (await (await adminAgent()).get("/admin/payments/attention").expect(200)).body.data as { items: Array<Record<string, any>>; truncated: boolean };
  const find = (items: Array<Record<string, any>>, w: World) => items.find((i) => i.id === w.id);

  it("lists bookings and walk-ins awaiting payment with the driver, station, amount, state and times", async () => {
    const b = await awaiting("booking");
    const wi = await awaiting("walk_in");
    const { items } = await list();
    const bi = find(items, b)!;
    const wii = find(items, wi)!;
    expect(bi).toMatchObject({ kind: "booking", payment: { status: "unpaid", amountDuePaise: DUE, revision: 0, corrections: 0 }, canWriteOff: true });
    // The same reference the driver sees on their booking.
    const driverSees = (await b.driverAgent.get("/bookings").expect(200)).body.data.bookings.find((x: { id: string }) => x.id === b.id);
    expect(bi.reference).toBe(driverSees.reference);
    expect(bi.reference).toMatch(/^BKG-[0-9A-F]{8}$/);
    expect(wii).toMatchObject({ kind: "walk_in", payment: { status: "unpaid", amountDuePaise: DUE }, canWriteOff: true });
    for (const i of [bi, wii]) {
      expect(typeof i.driverName).toBe("string");
      expect(i.driverName.length).toBeGreaterThan(0);
      expect(i.stationName).toMatch(/Views Hub/);
      expect(Number.isNaN(Date.parse(i.awaitingSince))).toBe(false);
      expect(i).not.toHaveProperty("processingSince");
    }
  });

  it("is oldest first", async () => {
    const { items } = await list();
    const times = items.map((i) => Date.parse(i.awaitingSince));
    expect(times).toEqual([...times].sort((x, y) => x - y));
  });

  it("shows a session a payment attempt holds as processing, and does not offer a write-off for it", async () => {
    for (const kind of KINDS) {
      const w = await awaiting(kind);
      await expect(makeEngine({ crashAfter: "claimed" }).pay(kind, w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
      const item = find((await list()).items, w)!;
      expect(item).toMatchObject({ payment: { status: "processing" }, canWriteOff: false, writeOffBlockedReason: "payment_in_progress" });
      expect(Number.isNaN(Date.parse(item.processingSince))).toBe(false);
    }
  });

  it("shows the corrected amount and revision", async () => {
    const w = await awaiting("walk_in");
    await w.ownerAgent.patch(correctUrl(w)).send({ consumedKwh: 12, reason: "Meter read wrongly" }).expect(200);
    expect(find((await list()).items, w)).toMatchObject({ payment: { amountDuePaise: 14_400, revision: 1, corrections: 1 } });
  });

  it("drops a session once it is paid or written off", async () => {
    for (const kind of KINDS) {
      const paid = await awaiting(kind);
      const off = await awaiting(kind);
      expect(find((await list()).items, paid)).toBeDefined();
      await pay(paid).expect(200);
      await (await adminAgent()).patch(writeOffUrl(off)).send({ reason: REASON_ADMIN }).expect(200);
      const { items } = await list();
      expect(find(items, paid)).toBeUndefined();
      expect(find(items, off)).toBeUndefined();
    }
  });

  it("does not list sessions that are not waiting for payment", async () => {
    const { items } = await list();
    expect(items.every((i) => i.payment.amountDuePaise > 0)).toBe(true);
  });

  it("carries no wallet marker, claim, idempotency key, payout or actor id", async () => {
    const w = await awaiting("booking");
    await expect(makeEngine({ crashAfter: "claimed" }).pay("booking", w.driverId, w.id)).rejects.toBeInstanceOf(Crash);
    expect(JSON.stringify(await list())).not.toMatch(INTERNAL);
  });

  it("is for admins only: a driver and an owner get 403, an anonymous caller 401", async () => {
    const w = await awaiting("walk_in");
    expect((await w.driverAgent.get("/admin/payments/attention")).status).toBe(403);
    expect((await w.ownerAgent.get("/admin/payments/attention")).status).toBe(403);
    expect((await request(app).get("/admin/payments/attention")).status).toBe(401);
  });

  it("is read only: listing changes nothing", async () => {
    const w = await awaiting("booking");
    const before = await raw(w);
    await list();
    await list();
    expect(await raw(w)).toEqual(before);
  });
});

describe("admin: the write-off from the list's point of view", () => {
  it("a booking write-off is offered, accepted, and the listed amount is the one written off", async () => {
    const w = await awaiting("booking");
    const admin = await adminAgent();
    const item = ((await admin.get("/admin/payments/attention")).body.data.items as Array<Record<string, any>>).find((i) => i.id === w.id)!;
    expect(item.canWriteOff).toBe(true);
    const res = await admin.patch(writeOffUrl(w)).send({ reason: REASON_ADMIN }).expect(200);
    expect(res.body.data.session).toMatchObject({ id: w.id, kind: "booking", status: "written_off" });
    expect((await raw(w)).payment?.audit?.[0]).toMatchObject({ action: "written_off", paiseBefore: item.payment.amountDuePaise });
  });

  it("a second write-off of the same session conflicts, and a short reason is refused", async () => {
    const w = await awaiting("walk_in");
    const admin = await adminAgent();
    expect((await admin.patch(writeOffUrl(w)).send({ reason: "short" })).status).toBe(400);
    await admin.patch(writeOffUrl(w)).send({ reason: REASON_ADMIN }).expect(200);
    expect((await admin.patch(writeOffUrl(w)).send({ reason: REASON_ADMIN })).status).toBe(409);
  });
});
