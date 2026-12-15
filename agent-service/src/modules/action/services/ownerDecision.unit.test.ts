/*
 * The station's decision on a booking the agent sent: found from EV Spot's own booking list, kept on the action once, and never for
 * the driver's own cancellation, an open booking, another kind of action, or a booking outside the watch window.
 */
import { describe, expect, it, vi } from "vitest";
import { driverSession } from "../../../test/fakes.js";
import type { EvSpotBooking } from "../../evspot/evspot.api.js";
import { toActionDTO } from "../dtos/action.dto.js";
import { OwnerDecisionService } from "./ownerDecision.service.js";

const NOW = Date.parse("2026-12-11T06:00:00.000Z");
const BOOKING_ID = "64b0000000000000000000b1";
const ACTION_ID = "64b0000000000000000000a7";
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const listed = (over: Partial<EvSpotBooking> = {}): EvSpotBooking => ({
  id: BOOKING_ID,
  reference: "BKG-4EAC9477",
  stationId: "64b0000000000000000000d1",
  stationName: "Mariene charger",
  startsAt: "2026-12-11T04:30:00.000Z",
  endsAt: "2026-12-11T05:30:00.000Z",
  bookedAt: "2026-12-10T09:00:00.000Z",
  energyKwh: 10,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 3000,
  estimatedCostPaise: 12_000,
  amountPaise: 3000,
  refundedPaise: 3000,
  paymentStatus: "refunded",
  status: "rejected",
  statusNote: "Charger 2 is under maintenance that day.",
  payment: { status: "not_due", amountDuePaise: 0, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" },
  charging: { state: "not_started" },
  ...over,
});

/** A booking action as the repository holds it: the kind, status, params and result the service reads. */
const action = (over: Record<string, unknown> = {}) => ({
  _id: ACTION_ID,
  kind: "booking",
  status: "succeeded",
  createdAt: new Date("2026-12-10T09:00:00.000Z"),
  expiresAt: new Date("2026-12-10T09:10:00.000Z"),
  paramsHash: "a".repeat(64),
  params: { stationId: "64b0000000000000000000d1", carId: "64b0000000000000000000c1", chargerIndex: 1, startsAt: "2026-12-11T04:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 },
  result: { bookingId: BOOKING_ID, reference: "BKG-4EAC9477", bookingStatus: "pending", bookingFeePaise: 3000 },
  ...over,
});

/** An in-memory stand-in for the repository's two methods, with the same conditional write. */
function fakeActions(rows: Record<string, unknown>[]) {
  return {
    listForConversation: vi.fn(async () => rows.slice(0, 1)),
    recordOwnerDecision: vi.fn(async (_driverId: string, id: string, d: { ownerDecision: string; bookingStatus: string; ownerReason?: string; refundedPaise: number }) => {
      const row = rows.find((r) => String(r._id) === id && r.kind === "booking" && r.status === "succeeded" && !(r.result as { ownerDecision?: string }).ownerDecision);
      if (!row) return null;
      Object.assign(row.result as object, { ownerDecision: d.ownerDecision, bookingStatus: d.bookingStatus, refundedPaise: d.refundedPaise, ...(d.ownerReason ? { ownerReason: d.ownerReason } : {}) });
      return row;
    }),
  };
}

function setup(rows: Record<string, unknown>[], bookings: EvSpotBooking[] | Error) {
  const actions = fakeActions(rows);
  const evspot = {
    listBookings: vi.fn(async () => {
      if (bookings instanceof Error) throw bookings;
      return bookings;
    }),
  };
  const service = new OwnerDecisionService(actions as never, evspot, logger, () => NOW);
  return { service, actions, evspot, driver: driverSession() };
}

describe("the station's decision on the driver's latest agent booking", () => {
  it("a rejection is found, kept on the action, and reported once", async () => {
    const row = action();
    const { service, driver, actions } = setup([row], [listed()]);

    const first = await service.recordNewDecision(driver, "conv-1");
    expect(first?.status).toBe("rejected");
    expect(row.result).toMatchObject({ ownerDecision: "station_rejected", bookingStatus: "rejected", refundedPaise: 3000 });
    expect(row.status).toBe("succeeded"); // the action itself stays succeeded

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(actions.recordOwnerDecision).toHaveBeenCalledTimes(1); // the second read sees the decision already kept
  });

  it("a cancellation by the station keeps its reason without the server's prefix", async () => {
    const row = action();
    const { service, driver } = setup([row], [listed({ status: "cancelled", statusNote: "Cancelled by the station: Charger 2 has a fault.", refundedPaise: 0 })]);

    expect((await service.recordNewDecision(driver, "conv-1"))?.status).toBe("cancelled");
    expect(row.result).toMatchObject({ ownerDecision: "station_cancelled", ownerReason: "Charger 2 has a fault." });
  });

  it("the driver's own cancellation is not a station decision", async () => {
    const row = action();
    const { service, driver, actions } = setup([row], [listed({ status: "cancelled", statusNote: "Cancelled by the driver.", refundedPaise: 3000 })]);

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(actions.recordOwnerDecision).not.toHaveBeenCalled();
    expect(row.result).not.toHaveProperty("ownerDecision");
  });

  it("a booking the station has not decided on yet is left alone", async () => {
    const row = action();
    const { service, driver } = setup([row], [listed({ status: "pending", statusNote: undefined, refundedPaise: 0 })]);

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(row.result).not.toHaveProperty("ownerDecision");
  });

  it("nothing is read when the latest action is a walk-in, not a succeeded booking, or already decided", async () => {
    for (const row of [action({ kind: "walk_in" }), action({ status: "proposed" }), action({ result: { bookingId: BOOKING_ID, ownerDecision: "station_rejected" } })]) {
      const { service, driver, evspot } = setup([row], [listed()]);
      expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
      expect(evspot.listBookings).not.toHaveBeenCalled();
    }
  });

  it("a booking that started more than a day ago is not watched any more", async () => {
    const { service, driver, evspot } = setup([action({ params: { ...action().params, startsAt: "2026-12-08T04:30:00.000Z" } })], [listed()]);

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(evspot.listBookings).not.toHaveBeenCalled();
  });

  it("a booking EV Spot no longer lists is not reported", async () => {
    const row = action();
    const { service, driver } = setup([row], [listed({ id: "64b0000000000000000000ff" })]);

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(row.result).not.toHaveProperty("ownerDecision");
  });

  it("when EV Spot cannot be read, nothing is recorded and the next read tries again", async () => {
    const row = action();
    const { service, driver, evspot } = setup([row], new Error("timeout"));

    expect(await service.recordNewDecision(driver, "conv-1")).toBeNull();
    expect(row.result).not.toHaveProperty("ownerDecision");
    expect(logger.warn).toHaveBeenCalled();

    evspot.listBookings.mockResolvedValueOnce([listed()]);
    expect((await service.recordNewDecision(driver, "conv-1"))?.status).toBe("rejected");
  });

  it("the decision appears on the action card as fixed wording, with the refund", () => {
    const row = action({
      result: {
        bookingId: BOOKING_ID,
        reference: "BKG-4EAC9477",
        bookingStatus: "rejected",
        ownerDecision: "station_rejected",
        ownerReason: "Charger 2 is under maintenance.",
        refundedPaise: 3000,
        bookingFeePaise: 3000,
      },
      createdAt: new Date("2026-12-10T09:00:00.000Z"),
      expiresAt: new Date("2026-12-10T09:10:00.000Z"),
      display: {},
    });
    const dto = toActionDTO(row as never);

    expect(dto.status).toBe("succeeded");
    expect(dto.result).toMatchObject({ ownerDecision: "station_rejected", ownerReason: "Charger 2 is under maintenance." });
    expect(dto.result?.message).toBe("The station rejected your booking request (BKG-4EAC9477). ₹30 has been refunded to your wallet.");
  });
});
