import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotApi } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

/*
 * Phase 7b: the agent reads the payment and charging status EV Spot reports, and nothing more. These tests pin that it parses the
 * server's contract, survives anything unexpected in it, repeats the server's words instead of inventing its own, and has no way to
 * pay, correct or write anything off.
 */
const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const json = (data: unknown) => new Response(JSON.stringify({ success: true, message: "ok", data }), { status: 200 });
const apiReturning = (data: unknown) => new EvSpotApi(new EvSpotClient("http://evspot.test", 1000, "k".repeat(40), vi.fn(async () => json(data)) as unknown as typeof fetch));

const payment = { status: "unpaid", amountDuePaise: 12000, amountPaidPaise: 0, revision: 1, amountBasis: "owner_entered" };
const charging = {
  state: "finished",
  startedAt: "2026-12-10T04:10:00.000Z",
  finishedAt: "2026-12-10T05:00:00.000Z",
  estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 24, source: "station_reported_estimate" },
  delivered: { energyKwh: 10, source: "owner_entered" },
};
const walkIn = {
  id: "64b0000000000000000000a1",
  active: true,
  status: "awaiting_payment",
  stationId: "s1",
  stationName: "Hub",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-10T04:00:00.000Z",
  payment,
  charging,
};
const booking = {
  id: "64b0000000000000000000b1",
  reference: "BKG-00000001",
  stationId: "s1",
  stationName: "Hub",
  startsAt: "2026-12-10T04:00:00.000Z",
  endsAt: "2026-12-10T05:00:00.000Z",
  bookedAt: "2026-12-09T04:00:00.000Z",
  energyKwh: 24,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 3000,
  estimatedCostPaise: 28800,
  amountPaise: 3000,
  refundedPaise: 0,
  paymentStatus: "paid",
  status: "awaiting_payment",
  payment,
  charging: { ...charging, estimate: { ...charging.estimate, source: "booking_request_estimate" } },
};

describe("the agent reads the payment and charging status", () => {
  it("parses a walk-in's status exactly as the server sends it", async () => {
    const [w] = await apiReturning({ walkIns: [walkIn] }).listWalkIns(creds);
    expect(w!.payment).toEqual(payment);
    expect(w!.charging).toEqual(charging);
  });

  it("parses a booking's status, keeping its estimate's own source", async () => {
    const [b] = await apiReturning({ bookings: [booking] }).listBookings(creds);
    expect(b!.payment).toEqual(payment);
    expect(b!.charging?.estimate?.source).toBe("booking_request_estimate");
    expect(b!.charging?.delivered).toEqual({ energyKwh: 10, source: "owner_entered" });
  });

  it("still reads a session from an older server that sends neither block", async () => {
    const { payment: _p, charging: _c, ...old } = walkIn;
    const [w] = await apiReturning({ walkIns: [old] }).listWalkIns(creds);
    expect(w!.id).toBe(walkIn.id);
    expect(w!.payment).toBeUndefined();
    expect(w!.charging).toBeUndefined();
  });

  it("does not fail the whole response on a malformed block: the block is dropped, the session is kept", async () => {
    const [w] = await apiReturning({ walkIns: [{ ...walkIn, payment: { status: 7 }, charging: "soon" }] }).listWalkIns(creds);
    expect(w!.status).toBe("awaiting_payment");
    expect(w!.payment).toBeUndefined();
    expect(w!.charging).toBeUndefined();
  });

  it("keeps a payment status, charging state or source it has never heard of, as sent", async () => {
    const odd = { ...walkIn, payment: { ...payment, status: "refunding" }, charging: { ...charging, state: "paused", estimate: { ...charging.estimate, source: "meter_reading" } } };
    const [w] = await apiReturning({ walkIns: [odd] }).listWalkIns(creds);
    expect([w!.payment?.status, w!.charging?.state, w!.charging?.estimate?.source]).toEqual(["refunding", "paused", "meter_reading"]);
  });

  it("still refuses a session status it does not know (so the caller says it cannot verify, never guesses), new blocks or not", async () => {
    await expect(apiReturning({ walkIns: [{ ...walkIn, status: "disputed" }] }).listWalkIns(creds)).rejects.toMatchObject({ reason: "bad_response" });
    await expect(apiReturning({ bookings: [{ ...booking, status: "disputed" }] }).listBookings(creds)).rejects.toMatchObject({ reason: "bad_response" });
  });

  it("reports a session as paid only if the server's payment status says paid", async () => {
    // A finished charge and a completed-looking status do not make a payment: the agent has only what the server reports.
    const [w] = await apiReturning({ walkIns: [{ ...walkIn, status: "completed", payment: { ...payment, status: "unpaid" } }] }).listWalkIns(creds);
    expect(w!.payment?.status).not.toBe("paid");
    const [p] = await apiReturning({ walkIns: [{ ...walkIn, status: "completed", payment: { ...payment, status: "paid", amountDuePaise: 0, amountPaidPaise: 12000 } }] }).listWalkIns(creds);
    expect(p!.payment?.status).toBe("paid");
  });

  it("has no way to pay, correct or write off: the API it holds only reads sessions and creates requests", () => {
    const methods = Object.getOwnPropertyNames(EvSpotApi.prototype).filter((m) => m !== "constructor");
    expect(methods.filter((m) => /pay|correct|writeoff|write_off|refund|owner|admin/i.test(m))).toEqual([]);
  });
});
