/*
 * The booking module's existing clean-up (BookingService.expireStale), which runs whenever bookings are read
 * (GET /bookings, GET /bookings/taken, the owner's booking pages). Not changed by the agent work; tested here because the
 * agent's own endpoints deliberately do not run it.
 * - Only eligible bookings change: pending ones whose slot has begun, and open cancellation requests whose slot has begun.
 * - It is safe under concurrency: each change is a conditional update, so however many reads run at once, each booking
 *   is closed once, refunded once and notified once.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";
import type { BookingStatus } from "./models/booking.model";

const { signedIn, createAccount } = await setupIntegration("evspot_expire_stale_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");

const HOUR = 3_600_000;
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;

describe("expireStale: eligible bookings only, once each, under concurrent reads", () => {
  it("closes, refunds and notifies each stale booking exactly once, and leaves every other booking alone", async () => {
    const ownerId = (await createAccount({ role: "owner" })).id;
    const s = await Station.create({
      code: "EVS-777001",
      ownerId,
      name: "Stale Hub",
      address: "MG Road, Kochi",
      latitude: 9.97,
      longitude: 76.28,
      connectors: [{ type: "CCS2" }, { type: "CCS2" }, { type: "CCS2" }],
      providerType: "station_owner",
      reviewStatus: "approved",
    });
    const a = await signedIn();
    const b = await signedIn();
    for (const d of [a, b]) await d.agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);

    const make = (userId: string, chargerIndex: number, status: BookingStatus, startsAt: Date, extra: Record<string, unknown> = {}) =>
      Booking.create({
        userId,
        stationId: s._id,
        ownerId,
        carId: new mongoose.Types.ObjectId(),
        stationName: s.name,
        carLabel: "Car",
        chargerIndex,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        energyKwh: 10,
        bookingFeePaise: 3000,
        energyPaise: 0,
        amountPaise: 3000,
        paymentStatus: "paid",
        status,
        holdsSlot: !["cancelled", "rejected"].includes(status),
        ...extra,
      });
    const t = (h: number) => new Date(Math.floor(Date.now() / HOUR) * HOUR + h * HOUR);

    // Eligible.
    const stalePending = await make(a.account.id, 0, "pending", t(-2));
    const staleCancel = await make(b.account.id, 0, "confirmed", t(-3), { cancellationRequest: { reason: "Car broke down", requestedAt: t(-5) } });
    // Not eligible: each must be left exactly as it is.
    const futurePending = await make(a.account.id, 1, "pending", t(+5));
    const pastConfirmed = await make(a.account.id, 1, "confirmed", t(-4));
    const decidedCancel = await make(b.account.id, 1, "confirmed", t(-6), { cancellationRequest: { reason: "x", requestedAt: t(-8), decision: "rejected", decidedAt: t(-7) } });
    const futureCancelRequest = await make(b.account.id, 2, "confirmed", t(+6), { cancellationRequest: { reason: "x", requestedAt: t(-1) } });
    const untouched = [futurePending, pastConfirmed, decidedCancel, futureCancelRequest];
    const snapshot = async () => Booking.find({ _id: { $in: untouched.map((x) => x._id) } }).lean();
    const before = await snapshot();
    const [balanceA, balanceB] = [await balance(a.agent), await balance(b.agent)];

    // Twenty reads at once, from both drivers and on two different read endpoints.
    const reads = Array.from({ length: 20 }, (_, i) =>
      i % 2 ? (i % 4 === 1 ? a : b).agent.get("/bookings") : a.agent.get(`/bookings/taken?stationId=${s.id}&chargerIndex=0&from=${t(-1).toISOString()}&to=${t(20).toISOString()}`),
    );
    expect((await Promise.all(reads)).map((r) => r.status)).toEqual(Array(20).fill(200));

    const p = (await Booking.findById(stalePending._id))!;
    expect([p.status, p.holdsSlot, p.refundedPaise]).toEqual(["rejected", false, 3000]);
    const c = (await Booking.findById(staleCancel._id))!;
    expect([c.status, c.holdsSlot, c.cancellationRequest?.decision, c.cancellationRequest?.auto]).toEqual(["cancelled", false, "approved", true]);

    // Exactly one refund each, and the balances moved by exactly one booking fee.
    expect(await WalletTransaction.countDocuments({ bookingId: stalePending._id, type: "refund" })).toBe(1);
    expect(await WalletTransaction.countDocuments({ bookingId: staleCancel._id, type: "refund" })).toBe(1);
    expect(await balance(a.agent)).toBe(balanceA + 3000);
    expect(await balance(b.agent)).toBe(balanceB + 3000);
    // Exactly one notification each.
    expect(await Notification.countDocuments({ userId: a.account.id, title: "Your booking was not confirmed" })).toBe(1);
    expect(await Notification.countDocuments({ userId: b.account.id, title: "Your cancellation was approved" })).toBe(1);

    expect(await snapshot()).toEqual(before);
  });
});
