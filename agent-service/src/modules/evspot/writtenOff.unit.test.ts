import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { walkInResultMessage } from "../action/services/walkInErrors.js";
import { EvSpotApi } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

/*
 * Phase 7e: EV Spot can now end an unpayable energy payment as `written_off`. The agent only reads sessions, so what it owes is to
 * read one without failing, and to word it truthfully. It gets no payment, correction or write-off ability.
 */
const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const json = (data: unknown) => new Response(JSON.stringify({ success: true, message: "ok", data }), { status: 200 });
const apiReturning = (data: unknown) => new EvSpotApi(new EvSpotClient("http://evspot.test", 1000, "k".repeat(40), vi.fn(async () => json(data)) as unknown as typeof fetch));

const walkIn = {
  id: "64b0000000000000000000a1",
  active: false,
  status: "written_off",
  stationId: "s1",
  stationName: "Hub",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-10T04:00:00.000Z",
  statusNote: "EV Spot support closed this payment. Nothing more is due.",
};
const booking = {
  id: "64b0000000000000000000b1",
  reference: "BKG-00000001",
  stationId: "s1",
  stationName: "Hub",
  startsAt: "2026-12-10T04:00:00.000Z",
  endsAt: "2026-12-10T05:00:00.000Z",
  bookedAt: "2026-12-09T04:00:00.000Z",
  energyKwh: 10,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 3000,
  estimatedCostPaise: 12000,
  amountPaise: 3000,
  refundedPaise: 0,
  paymentStatus: "paid",
  status: "written_off",
};

describe("the agent reads a written-off session", () => {
  it("lists a written-off walk-in without failing", async () => {
    const list = await apiReturning({ walkIns: [walkIn] }).listWalkIns(creds);
    expect(list.map((w) => w.status)).toEqual(["written_off"]);
  });

  it("lists a written-off booking without failing", async () => {
    const list = await apiReturning({ bookings: [booking] }).listBookings(creds);
    expect(list.map((b) => b.status)).toEqual(["written_off"]);
  });

  it("says what happened, truthfully, and does not offer to pay", () => {
    const text = walkInResultMessage("written_off");
    expect(text).toMatch(/closed/);
    expect(text).toMatch(/Nothing more is due/);
    expect(text).not.toMatch(/pay now|approve/i);
  });
});
