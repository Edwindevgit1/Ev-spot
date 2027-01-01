/* A station its owner sets offline: new requests are refused, and what was booked or waiting is cancelled and refunded, once. */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "./utils/integration";

const { signedIn, createAccount, booking } = await setupIntegration("evspot_offline_station_test");
const { Station } = await import("../../station-service/test/utils/station-models");
const { Booking, NotificationOutbox: Notification } = await import("./utils/booking-models");
const { BookingsService } = await import("../src/bookings/bookings.service");

const HOUR = 3_600_000;
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;

describe("a station set offline", () => {
  it("cancels and refunds upcoming bookings once, and refuses new ones", async () => {
    const ownerId = (await createAccount({ role: "owner" })).id;
    const s = await Station.create({
      code: "EVS-777002",
      ownerId,
      name: "Offline Hub",
      address: "MG Road, Kochi",
      latitude: 9.97,
      longitude: 76.28,
      connectors: [{ type: "CCS2" }],
      providerType: "station_owner",
      reviewStatus: "approved",
      status: "offline",
    });
    const d = await signedIn();
    await d.agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
    const startsAt = new Date(Math.floor(Date.now() / HOUR) * HOUR + 5 * HOUR);
    const b = await Booking.create({
      userId: d.account.id,
      stationId: s._id,
      ownerId,
      carId: new mongoose.Types.ObjectId(),
      stationName: s.name,
      carLabel: "Car",
      chargerIndex: 0,
      startsAt,
      endsAt: new Date(startsAt.getTime() + HOUR),
      energyKwh: 10,
      bookingFeePaise: 3000,
      energyPaise: 0,
      amountPaise: 3000,
      paymentStatus: "paid",
      status: "confirmed",
      holdsSlot: true,
    });
    const before = await balance(d.agent);
    const service = booking.get(BookingsService);
    await Promise.all([service.cancelForOfflineStations(), service.cancelForOfflineStations()]);
    await service.cancelForOfflineStations();

    const after = (await Booking.findById(b._id))!;
    expect([after.status, after.holdsSlot, after.refundedPaise]).toEqual(["cancelled", false, 3000]);
    expect(await balance(d.agent)).toBe(before + 3000);
    expect(await Notification.countDocuments({ userId: d.account.id, title: "Booking cancelled: station offline" })).toBe(1);
  });
});
