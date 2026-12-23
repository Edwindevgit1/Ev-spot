import { describe, expect, it } from "vitest";
import type { ChargingInfo, PaymentInfo } from "../../../types/sessionStatus.types";
import { chargingView, displayedDue, resolvePayment, SOURCE_LABEL } from "./energyPayment";

const pay = (o: Partial<PaymentInfo>): PaymentInfo => ({ status: "unpaid", amountDuePaise: 12_000, amountPaidPaise: 0, revision: 2, amountBasis: "owner_entered", ...o });

describe("resolvePayment: what the driver is shown and may do", () => {
  it("unpaid and awaiting payment: shows the amount, the revision, and allows Pay", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({}) })).toEqual({ kind: "unpaid", amountDuePaise: 12_000, revision: 2, canPay: true });
  });
  it("unpaid but the session is not awaiting payment: no Pay", () => {
    expect(resolvePayment({ sessionStatus: "charging", payment: pay({}) })?.canPay).toBe(false);
  });
  it("unpaid with nothing due: no Pay", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ amountDuePaise: 0 }) })?.canPay).toBe(false);
  });
  it("processing: shows the amount, no Pay", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ status: "processing" }) })).toEqual({ kind: "processing", amountDuePaise: 12_000, canPay: false });
  });
  it("paid: shows the amount paid, no Pay", () => {
    expect(resolvePayment({ sessionStatus: "completed", payment: pay({ status: "paid", amountDuePaise: 0, amountPaidPaise: 12_000 }) })).toEqual({
      kind: "paid",
      amountPaidPaise: 12_000,
      canPay: false,
    });
  });
  it("written off: shows the written-off amount, no Pay", () => {
    expect(resolvePayment({ sessionStatus: "written_off", payment: pay({ status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 9_000 }) })).toEqual({
      kind: "written_off",
      amountWrittenOffPaise: 9_000,
      canPay: false,
    });
  });
  it("written off without an amount: the amount is left out, never shown as zero", () => {
    const v = resolvePayment({ sessionStatus: "written_off", payment: pay({ status: "written_off", amountWrittenOffPaise: undefined }) });
    expect(v).toEqual({ kind: "written_off", canPay: false });
  });
  it("not due: no Pay", () => {
    expect(resolvePayment({ sessionStatus: "charging", payment: pay({ status: "not_due", amountDuePaise: 0 }) })).toEqual({ kind: "not_due", canPay: false });
  });
  it("an unrecognised status fails safe: unknown, no Pay", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ status: "refunded_somehow" }) })).toEqual({ kind: "unknown", canPay: false });
  });
  it("a garbage amount is never payable", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ amountDuePaise: Number.NaN }) })?.canPay).toBe(false);
    expect(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ amountDuePaise: -5 }) })?.canPay).toBe(false);
  });
  it("without a payment block, an old server is read the old way; otherwise nothing is shown", () => {
    expect(resolvePayment({ sessionStatus: "awaiting_payment", legacyDuePaise: 5_000 })).toEqual({ kind: "unpaid", amountDuePaise: 5_000, canPay: true });
    expect(resolvePayment({ sessionStatus: "awaiting_payment" })).toBeNull();
    expect(resolvePayment({ sessionStatus: "completed", legacyDuePaise: 5_000 })).toBeNull();
  });
  it("the amount sent is the amount shown", () => {
    expect(displayedDue(resolvePayment({ sessionStatus: "awaiting_payment", payment: pay({ amountDuePaise: 14_400 }) }))).toBe(14_400);
    expect(displayedDue(resolvePayment({ sessionStatus: "completed", payment: pay({ status: "paid" }) }))).toBeUndefined();
  });
});

describe("chargingView: what the station recorded, never live data", () => {
  it("not started", () => {
    expect(chargingView({ state: "not_started" })).toEqual({ state: "not_started", headline: "Charging has not started" });
  });
  it("not applicable and absent show nothing", () => {
    expect(chargingView({ state: "not_applicable" })).toBeNull();
    expect(chargingView(undefined)).toBeNull();
  });
  it("an unknown state fails safe", () => {
    expect(chargingView({ state: "overclocked" })?.state).toBe("unavailable");
  });
  it("walk-in charging: levels, estimate and the station source label, with the start time", () => {
    const c: ChargingInfo = { state: "charging", startedAt: "2026-12-10T04:10:00.000Z", estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 30, source: "station_reported_estimate" } };
    const v = chargingView(c)!;
    expect(v.state).toBe("charging");
    expect(v.estimate).toMatchObject({ levels: "Start 20%, target 80%", energy: "30 kWh", sourceLabel: "Reported by the station; entered by the owner" });
    expect(v.startedAt).toBe(c.startedAt);
    expect(v.delivered).toBeUndefined();
    expect(v.finishedAt).toBeUndefined();
  });
  it("booking charging: the estimate is labelled as from the booking request, not the station", () => {
    const v = chargingView({ state: "charging", estimate: { startSocPercent: 10, targetSocPercent: 90, energyKwh: 32, source: "booking_request_estimate" } })!;
    expect(v.estimate?.sourceLabel).toBe("From your booking request");
    expect(v.estimate?.sourceLabel).not.toMatch(/station/i);
  });
  it("the two source labels are the specified wording", () => {
    expect(SOURCE_LABEL.booking_request_estimate).toBe("From your booking request");
    expect(SOURCE_LABEL.station_reported_estimate).toBe("Reported by the station; entered by the owner");
  });
  it("finished: delivered energy as the owner entered it, finish time, and the estimate kept separate", () => {
    const v = chargingView({
      state: "finished",
      finishedAt: "2026-12-10T05:00:00.000Z",
      estimate: { energyKwh: 30, source: "station_reported_estimate" },
      delivered: { energyKwh: 10, source: "owner_entered" },
    })!;
    expect(v.delivered).toEqual({ energy: "10 kWh", sourceLabel: "Entered by the owner", recognised: true });
    expect(v.estimate?.energy).toBe("30 kWh");
    expect(v.finishedAt).toBe("2026-12-10T05:00:00.000Z");
  });
  it("delivered is never taken from the estimate", () => {
    const v = chargingView({ state: "finished", estimate: { energyKwh: 30, source: "station_reported_estimate" } })!;
    expect(v.delivered).toBeUndefined();
  });
  it("missing values are left out, never shown as zero", () => {
    const v = chargingView({ state: "charging", estimate: { energyKwh: 30, source: "booking_request_estimate" } })!;
    expect(v.estimate?.levels).toBeUndefined();
    expect(v.startedAt).toBeUndefined();
    expect(JSON.stringify(v)).not.toMatch(/\b0 kWh|0%/);
    const noEstimate = chargingView({ state: "charging" })!;
    expect(noEstimate.estimate).toBeUndefined();
  });
  it("an unrecognised source is said to be unrecognised, never passed off as the station's", () => {
    const v = chargingView({ state: "charging", estimate: { energyKwh: 5, source: "satellite" } })!;
    expect(v.estimate).toMatchObject({ sourceLabel: "Source not recognised", recognised: false });
  });
  it("a finish time sent while still charging is not shown", () => {
    expect(chargingView({ state: "charging", finishedAt: "2026-12-10T05:00:00.000Z" })!.finishedAt).toBeUndefined();
  });
});
