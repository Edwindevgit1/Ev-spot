import { describe, expect, it } from "vitest";
import type { Booking } from "../modules/booking/services/booking.service";
import type { WalkIn } from "../modules/walkin/constants/walkIn.types";
import type { ChargingInfo, PaymentInfo } from "./sessionStatus.types";

/*
 * Phase 7b: the client's types for the payment and charging status match the server's contract. The objects below are written the way
 * the server sends them; if a type drifts from the contract, this file stops compiling. Values the client does not know are allowed,
 * because the server may add some and the client must show a fallback rather than crash.
 */
const payment: PaymentInfo = { status: "unpaid", amountDuePaise: 12000, amountPaidPaise: 0, revision: 1, amountBasis: "owner_entered" };
const charging: ChargingInfo = {
  state: "finished",
  startedAt: "2026-12-10T04:10:00.000Z",
  finishedAt: "2026-12-10T05:00:00.000Z",
  estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 24, source: "station_reported_estimate" },
  delivered: { energyKwh: 10, source: "owner_entered" },
};

describe("payment and charging status types", () => {
  it("accept exactly what the server sends, on a walk-in and on a booking", () => {
    const w = { id: "w1", active: true, status: "awaiting_payment", stationId: "s", stationName: "S", carLabel: "C", tariffPaisePerKwh: 1200, requestedAt: "x", payment, charging } satisfies WalkIn;
    const b = { ...({} as Booking), payment, charging } satisfies Partial<Booking>;
    expect(w.payment.status).toBe("unpaid");
    expect(b.charging.delivered?.source).toBe("owner_entered");
  });

  it("accept written-off, processing and not-applicable values", () => {
    const written: PaymentInfo = { ...payment, status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 12000 };
    const processing: PaymentInfo = { ...payment, status: "processing" };
    const none: ChargingInfo = { state: "not_applicable" };
    expect([written.status, processing.status, none.state]).toEqual(["written_off", "processing", "not_applicable"]);
  });

  it("accept values a newer server might send, so the client can fall back instead of failing", () => {
    const future: PaymentInfo = { ...payment, status: "refunding", amountBasis: "meter" };
    const futureCharging: ChargingInfo = { state: "paused", estimate: { energyKwh: 1, source: "something_new" } };
    expect([future.status, futureCharging.state]).toEqual(["refunding", "paused"]);
  });

  it("leave the blocks optional, so an older server's response still fits", () => {
    const old = { id: "w1", active: true, status: "requested", stationId: "s", stationName: "S", carLabel: "C", tariffPaisePerKwh: 1200, requestedAt: "x" } satisfies WalkIn;
    expect(old).not.toHaveProperty("payment");
  });
});
