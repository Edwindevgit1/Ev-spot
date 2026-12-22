/*
 * Phase 7f: a payment attempt that stalls past its lease and then wakes up. Unlike a crash (energyPayment.test.ts), the old
 * attempt is still running: its claim has been released, and the session may since have been corrected or written off. It must
 * not be able to take money then. The stall is placed with the engine's `afterStep` seam, between the claim and the debit.
 */
import type { IStationSource } from "../../interfaces/core/sources";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_stale_attempt_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { StationRepository } = await import("../../../../server/src/modules/station/repositories/station.repository.js");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService } = await import("./energyPayment.service");
const { StuckPaymentService } = await import("./stuckPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { PAYMENT_LEASE_MS, energyKey } = await import("./energyPayment.constants");
type SessionKind = import("./energyPayment.service").SessionKind;
type PaymentStep = import("./energyPayment.service").PaymentStep;

const TARIFF = 1200;
const KWH = 10;
const DUE = KWH * TARIFF;
const NEW_KWH = 8;
const NEW_DUE = NEW_KWH * TARIFF;
const FEE = 3000;
const SOC = { socCurrent: 20, socTarget: 80 };
const KINDS: SessionKind[] = ["booking", "walk_in"];
const LATER = PAYMENT_LEASE_MS + 60_000;
const ADMIN_ID = "65a000000000000000000001";

const adapters = [bookingAdapter, walkInAdapter];
const notify = vi.fn().mockResolvedValue(undefined);
function engine(options: { later?: number; afterStep?: (step: PaymentStep) => Promise<void> } = {}) {
  return new EnergyPaymentService(adapters, new WalletService(new WalletRepository(), true), new CommissionService(new SubscriptionRepository()), notify, {
    ...(options.later ? { now: () => new Date(Date.now() + options.later!) } : {}),
    ...(options.afterStep ? { afterStep: options.afterStep } : {}),
  });
}
const stuck = () => new StuckPaymentService(adapters, new StationRepository() as unknown as IStationSource, engine(), notify);
const balance = async (userId: string): Promise<number> => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;

let counter = 0;
async function awaiting(kind: SessionKind) {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${7000 + n}`,
    ownerId: owner.id,
    name: `Stale Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-SA-${3000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  const carId = car.body.data.car.id as string;
  let id: string;
  if (kind === "booking") {
    const startsAt = new Date();
    startsAt.setUTCDate(startsAt.getUTCDate() + 2);
    startsAt.setUTCHours(4, 30, 0, 0);
    const booked = await agent.post("/bookings").send({ ...SOC, stationId: station.id, carId, startsAt: startsAt.toISOString(), chargerIndex: 0 });
    id = booked.body.data.booking.id as string;
    await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: KWH }).expect(200);
  } else {
    const asked = await agent.post("/walk-ins").send({ stationId: station.id, carId });
    id = asked.body.data.walkIn.id as string;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: KWH }).expect(200);
  }
  return { kind, id, ownerId: owner.id, driverId: driver.id, driverBefore: await balance(driver.id), ownerBefore: await balance(owner.id) };
}
type World = Awaited<ReturnType<typeof awaiting>>;
const sessionOf = async (w: World) => (w.kind === "booking" ? await Booking.findById(w.id) : await WalkIn.findById(w.id))!;
const debits = async (w: World) => (await WalletTransaction.find({ userId: w.driverId, requestKey: `${energyKey(w.id)}#debit` })).map((d) => d.amountPaise);

/** An attempt that claims the session, then stalls: `meanwhile` happens (after the lease) before it reaches the wallet. */
async function stalledPay(w: World, meanwhile: () => Promise<void>) {
  let done = false;
  const slow = engine({
    afterStep: async (step) => {
      if (step !== "claimed" || done) return;
      done = true;
      await meanwhile();
    },
  });
  return slow.pay(w.kind, w.driverId, w.id).then(
    () => "completed",
    (e: { statusCode?: number }) => e.statusCode ?? e,
  );
}
/** The sweep, two minutes on: the lease has passed and no money has moved, so it releases the claim. */
const sweepReleases = async () => expect(await engine({ later: LATER }).sweep()).toMatchObject({ released: 1, failed: 0 });

describe("an attempt that wakes up after its claim was released takes no money", () => {
  for (const kind of KINDS) {
    it(`${kind}: after the release alone, and the driver can then pay once`, async () => {
      const w = await awaiting(kind);
      expect(await stalledPay(w, sweepReleases)).toBe(409);
      expect(await balance(w.driverId)).toBe(w.driverBefore);
      expect(await debits(w)).toEqual([]);
      expect((await sessionOf(w)).payment?.state).toBe("due");
      await engine().pay(kind, w.driverId, w.id);
      expect(await balance(w.driverId)).toBe(w.driverBefore - DUE);
      expect(await debits(w)).toEqual([DUE]);
    });

    it(`${kind}: after the owner corrected the energy, so only the corrected amount is ever taken`, async () => {
      const w = await awaiting(kind);
      const result = await stalledPay(w, async () => {
        await sweepReleases();
        await stuck().correctEnergy(kind, w.ownerId, w.id, NEW_KWH, "meter misread");
      });
      expect(result).toBe(409);
      expect(await balance(w.driverId)).toBe(w.driverBefore);
      expect((await sessionOf(w)).status).toBe("awaiting_payment");
      await engine().pay(kind, w.driverId, w.id);
      expect(await balance(w.driverId)).toBe(w.driverBefore - NEW_DUE);
      expect(await debits(w)).toEqual([NEW_DUE]);
      expect(await balance(w.ownerId)).toBe(w.ownerBefore + NEW_DUE + (kind === "booking" ? FEE : 0));
    });

    it(`${kind}: after an admin wrote the payment off, so a written-off session is never charged`, async () => {
      const w = await awaiting(kind);
      const result = await stalledPay(w, async () => {
        await sweepReleases();
        await stuck().writeOff(kind, ADMIN_ID, w.id, "driver unreachable for weeks");
      });
      expect(result).toBe(409);
      expect(await balance(w.driverId)).toBe(w.driverBefore);
      expect(await debits(w)).toEqual([]);
      expect((await sessionOf(w)).status).toBe("written_off");
    });
  }

  it("the same when a second request took the claim over, found too little money and released it", async () => {
    const w = await awaiting("walk_in");
    const result = await stalledPay(w, async () => {
      await Wallet.updateOne({ userId: w.driverId }, { $set: { balancePaise: 0 } });
      await expect(engine({ later: LATER }).pay("walk_in", w.driverId, w.id)).rejects.toMatchObject({ statusCode: 400 });
      await stuck().correctEnergy("walk_in", w.ownerId, w.id, NEW_KWH, "meter misread");
      await Wallet.updateOne({ userId: w.driverId }, { $set: { balancePaise: w.driverBefore } });
    });
    expect(result).toBe(409);
    expect(await balance(w.driverId)).toBe(w.driverBefore);
    expect(await debits(w)).toEqual([]);
  });
});
