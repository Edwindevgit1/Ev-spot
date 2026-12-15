/*
 * The fixed wording for a booking the station turned down (rejected, or cancelled by the station). The driver's own cancellation
 * is never announced. The decision itself and the once-only rule are tested in action/services/ownerDecision.unit.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { EvSpotBooking } from "../../evspot/evspot.api.js";
import { ownerDecisionNotice, REJECTION_OPTIONS } from "./bookingRejection.js";

const booking = (over: Partial<EvSpotBooking> = {}): EvSpotBooking => ({
  id: "64b0000000000000000000b1",
  reference: "BK-1001",
  stationId: "64b0000000000000000000d1",
  stationName: "Marine Drive Hub",
  startsAt: "2026-12-11T04:30:00.000Z", // 10:00 India time
  endsAt: "2026-12-11T05:30:00.000Z",
  bookedAt: "2026-12-10T09:00:00.000Z",
  energyKwh: 10,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 5000,
  estimatedCostPaise: 17_000,
  amountPaise: 5000,
  refundedPaise: 5000,
  paymentStatus: "refunded",
  status: "rejected",
  statusNote: "Charger 2 is under maintenance that day.",
  payment: { status: "not_due", amountDuePaise: 0, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" },
  charging: { state: "not_started" },
  ...over,
});

describe("the notice for a booking the station turned down", () => {
  it("a rejection: the station, the time, the owner's reason, the refund and the two ways forward", () => {
    expect(ownerDecisionNotice(booking())).toBe(
      [
        "The station owner rejected your booking at Marine Drive Hub for 11 Dec, 10:00 am (BK-1001).",
        'Their reason: "Charger 2 is under maintenance that day."',
        "₹50.00 has been refunded to your wallet.",
        REJECTION_OPTIONS,
      ].join("\n"),
    );
  });

  it("a cancellation by the station: the reason without the server's prefix", () => {
    const text = ownerDecisionNotice(booking({ status: "cancelled", statusNote: "Cancelled by the station: Charger 2 has a fault." }))!;
    expect(text).toContain("The station owner cancelled your booking at Marine Drive Hub for 11 Dec, 10:00 am (BK-1001).");
    expect(text).toContain('Their reason: "Charger 2 has a fault."');
    expect(text).not.toContain("Cancelled by the station");
  });

  it("the driver's own cancellation is never announced", () => {
    expect(ownerDecisionNotice(booking({ status: "cancelled", statusNote: "Cancelled by the driver.", refundedPaise: 5000 }))).toBeNull();
  });

  it("a booking still open is never announced", () => {
    expect(ownerDecisionNotice(booking({ status: "pending", statusNote: undefined, refundedPaise: 0 }))).toBeNull();
  });

  it("gives the owner's words only: control characters removed, and a length limit", () => {
    const text = ownerDecisionNotice(booking({ statusNote: `Line one\n\nLine two\u0007 ${"x".repeat(400)}` }))!;
    const reason = text.split("\n").find((l) => l.startsWith("Their reason"))!;
    expect(reason.includes("\n") || reason.includes("\u0007")).toBe(false);
    expect(reason.length).toBeLessThan(330);
  });

  it("no refund line when nothing was refunded", () => {
    expect(ownerDecisionNotice(booking({ refundedPaise: 0 }))).not.toMatch(/refunded/);
  });

  it("the fixed wording never claims a booking, payment or confirmation", () => {
    const text = ownerDecisionNotice(booking())!;
    expect(text).not.toMatch(/\b(booked|confirmed|approved|paid|deducted|reserved)\b/i);
    expect(text.endsWith(REJECTION_OPTIONS)).toBe(true);
  });
});
