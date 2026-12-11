/*
 * The booking calls of EvSpotApi (bookingQuote, walletBalance, listBookings, createBooking) over real HTTP against a stub
 * EV Spot server: the request that goes out, the answers that are accepted, and every way the server can fail. No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DRIVER_ID, startStubServer, TOKEN, type StubReply, type StubServer } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "./errors.js";
import { type CreateBookingRequest, EvSpotApi } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

const AGENT_KEY = "k".repeat(40);
const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const STATION = "64b0000000000000000000d1";
const CAR = "64b0000000000000000000c1";
const KEY = "0b9c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3";

const ok = (data: unknown, status = 200): StubReply => ({ status, body: { success: true, message: "ok", data } });
const fail = (status: number, code: string | undefined, message: string): StubReply => ({ status, body: { success: false, message, ...(code ? { code } : {}) } });

const bookingDto = (over: Record<string, unknown> = {}) => ({
  id: "64b0000000000000000000b1",
  reference: "BKG-000000B1",
  stationId: STATION,
  stationName: "Marine Drive Hub",
  chargerId: "EVS-000900-C1",
  chargerType: "DC",
  carLabel: "Nexon",
  startsAt: "2026-12-12T04:30:00.000Z",
  endsAt: "2026-12-12T05:30:00.000Z",
  bookedAt: "2026-12-10T10:00:00.000Z",
  socCurrent: 20,
  socTarget: 80,
  energyKwh: 24,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 3000,
  estimatedCostPaise: 28800,
  amountPaise: 3000,
  refundedPaise: 0,
  paymentStatus: "paid",
  status: "pending",
  freeCancelUntil: "2026-12-12T01:30:00.000Z",
  ...over,
});
const quote = {
  batteryKwh: 40,
  socCurrent: 20,
  socTarget: 80,
  energyKwh: 24,
  tariffPaisePerKwh: 1200,
  estimatedCostPaise: 28800,
  estimatedMinutes: 29,
  bookingFeePaise: 3000,
  amountPaise: 3000,
  chargerIndex: 0,
  chargerId: "EVS-000900-C1",
};
const req: CreateBookingRequest = { stationId: STATION, carId: CAR, startsAt: "2026-12-12T04:30:00.000Z", socCurrent: 20, socTarget: 80, chargerIndex: 0, clientRequestId: KEY };

let stub: StubServer;
let api: EvSpotApi;
beforeAll(async () => {
  stub = await startStubServer();
  // A short client timeout, so the "too slow" cases do not wait; createBooking has its own, longer one (see the unit test).
  api = new EvSpotApi(new EvSpotClient(stub.url, 300, AGENT_KEY));
});
afterAll(async () => stub.close());
beforeEach(() => {
  stub.requests.length = 0;
  stub.handle(() => ({ status: 404, body: {} }));
});

describe("bookingQuote", () => {
  it("asks GET /bookings/quote as the driver and returns the checked answer", async () => {
    stub.handle(() => ok(quote));
    expect(await api.bookingQuote(creds, { stationId: STATION, carId: CAR, socCurrent: 20, socTarget: 80, chargerIndex: 0 })).toEqual(quote);
    const r = stub.requests[0]!;
    expect(r.method).toBe("GET");
    expect(r.path).toBe(`/bookings/quote?stationId=${STATION}&carId=${CAR}&socCurrent=20&socTarget=80&chargerIndex=0`);
    expect(r.headers).toMatchObject({ cookie: `ev_${DRIVER_ID}_access=${TOKEN}`, "x-session-role": DRIVER_ID, "x-evspot-agent-key": AGENT_KEY });
  });
  it("leaves chargerIndex out when none is given, and passes the server's refusal on", async () => {
    stub.handle(() => fail(400, undefined, "That charger does not fit your car."));
    await expect(api.bookingQuote(creds, { stationId: STATION, carId: CAR, socCurrent: 20, socTarget: 80 })).rejects.toMatchObject({ status: 400, message: "That charger does not fit your car." });
    expect(stub.requests[0]!.path).not.toContain("chargerIndex");
  });
});

describe("walletBalance", () => {
  it("returns only the balance", async () => {
    stub.handle(() => ok({ balancePaise: 12_000, topUpEnabled: true, totals: {}, transactions: [], refunds: [] }));
    expect(await api.walletBalance(creds)).toEqual({ balancePaise: 12_000 });
    expect(stub.requests[0]!.path).toBe("/wallet");
  });
});

describe("listBookings", () => {
  it("returns the bookings in the shape this service reads, ignoring other fields", async () => {
    stub.handle(() => ok({ bookings: [bookingDto(), bookingDto({ id: "64b0000000000000000000b2", status: "confirmed" })] }));
    const list = await api.listBookings(creds);
    expect(list.map((b) => [b.id, b.status])).toEqual([
      ["64b0000000000000000000b1", "pending"],
      ["64b0000000000000000000b2", "confirmed"],
    ]);
    expect(list[0]).not.toHaveProperty("carLabel");
  });
  it("does not accept a booking status it does not know", async () => {
    stub.handle(() => ok({ bookings: [bookingDto({ status: "teleported" })] }));
    await expect(api.listBookings(creds)).rejects.toBeInstanceOf(EvSpotUnavailableError);
  });
});

describe("createBooking", () => {
  it("POSTs exactly the booking request with its clientRequestId, as the driver, and returns a new booking", async () => {
    stub.handle(() => ok({ booking: bookingDto(), replayed: false }, 201));
    const res = await api.createBooking(creds, req, "rid-12345678");
    expect(res.replayed).toBe(false);
    expect(res.booking).toMatchObject({ id: "64b0000000000000000000b1", reference: "BKG-000000B1", status: "pending", bookingFeePaise: 3000 });
    const r = stub.requests[0]!;
    expect(r.method).toBe("POST");
    expect(r.path).toBe("/bookings");
    expect(JSON.parse(r.body)).toEqual(req);
    expect(r.headers).toMatchObject({
      "content-type": "application/json",
      cookie: `ev_${DRIVER_ID}_access=${TOKEN}`,
      "x-session-role": DRIVER_ID,
      "x-evspot-agent-key": AGENT_KEY,
      "x-request-id": "rid-12345678",
    });
    // The driver's token travels in the cookie only, never in the body or the URL.
    expect(r.body).not.toContain(TOKEN);
    expect(r.path).not.toContain(TOKEN);
  });

  it("returns a replay (200, replayed true) as the same booking", async () => {
    stub.handle(() => ok({ booking: bookingDto(), replayed: true }));
    expect(await api.createBooking(creds, req)).toMatchObject({ replayed: true, booking: { id: "64b0000000000000000000b1" } });
  });

  it("makes exactly one call, even when it fails: it never retries by itself", async () => {
    stub.handle(() => ({ status: 503, body: { success: false, message: "down" } }));
    await expect(api.createBooking(creds, req)).rejects.toBeInstanceOf(EvSpotUnavailableError);
    expect(stub.requests).toHaveLength(1);
  });

  it.each([
    [409, "SLOT_TAKEN", "That slot was just booked. Pick another time."],
    [409, "DRIVER_ALREADY_BOOKED", "You already have a charging slot at this time."],
    [409, "IDEMPOTENCY_KEY_REUSED", "That request ID was already used for a different booking."],
    [400, "INSUFFICIENT_BALANCE", "Not enough money in your wallet."],
    [400, "VALIDATION", "Pick a time from now on."],
    [404, "NOT_FOUND", "Charging station not found."],
    [403, "ACCOUNT_BLOCKED", "Your account is blocked."],
    [429, "RATE_LIMITED", "Too many requests."],
  ])("turns %i %s into an EvSpotApiError with the server's own code and message", async (status, code, message) => {
    stub.handle(() => fail(status, code, message));
    await expect(api.createBooking(creds, req)).rejects.toMatchObject({ name: "EvSpotApiError", status, code, message });
  });

  it("turns 401 (expired session) into an EvSpotApiError with status 401, so the caller can ask the driver to sign in", async () => {
    stub.handle(() => fail(401, "UNAUTHENTICATED", "Please sign in."));
    const e = await api.createBooking(creds, req).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EvSpotApiError);
    expect((e as EvSpotApiError).status).toBe(401);
  });

  it.each([500, 502, 503])("treats %i as unavailable (the outcome is not known)", async (status) => {
    stub.handle(() => ({ status, body: { success: false, message: "boom" } }));
    await expect(api.createBooking(creds, req)).rejects.toMatchObject({ name: "EvSpotUnavailableError", reason: "server_error", status });
  });

  it("treats an answer that does not arrive in time as unavailable (timeout)", async () => {
    // The shared client's own timeout (300 ms here) applies to reads; createBooking's longer one is checked in the unit test.
    stub.handle(() => ({ ...ok({}), delayMs: 1000 }));
    await expect(api.bookingQuote(creds, { stationId: STATION, carId: CAR, socCurrent: 20, socTarget: 80 })).rejects.toMatchObject({ name: "EvSpotUnavailableError", reason: "timeout" });
  });

  it.each([
    ["not JSON", { status: 200, raw: "<html>gateway</html>" } satisfies StubReply],
    ["an empty body", { status: 201, raw: "" } satisfies StubReply],
    ["success:false with a 200", { status: 200, body: { success: false, message: "?" } } satisfies StubReply],
    ["no data", { status: 201, body: { success: true, message: "ok" } } satisfies StubReply],
    ["a booking without replayed", ok({ booking: bookingDto() }, 201)],
    ["replayed that is not a boolean", ok({ booking: bookingDto(), replayed: "no" }, 201)],
    ["a booking missing its id", ok({ booking: { ...bookingDto(), id: undefined }, replayed: false }, 201)],
    ["a fee that is not a number", ok({ booking: bookingDto({ bookingFeePaise: "30" }), replayed: false }, 201)],
  ])("never reports success for %s: the outcome is treated as unknown", async (_name, reply) => {
    stub.handle(() => reply);
    await expect(api.createBooking(creds, req)).rejects.toBeInstanceOf(EvSpotUnavailableError);
  });

  it("refuses ids that are not EV Spot ids before sending anything", async () => {
    await expect(api.createBooking(creds, { ...req, stationId: "../admin" })).rejects.toThrow(/Not an EV Spot id/);
    await expect(api.createBooking(creds, { ...req, carId: `${CAR}&x=1` })).rejects.toThrow(/Not an EV Spot id/);
    expect(stub.requests).toHaveLength(0);
  });
});

describe("quote, wallet and list answers in the wrong shape are never data", () => {
  it.each([
    ["quote without a fee", () => api.bookingQuote(creds, { stationId: STATION, carId: CAR, socCurrent: 20, socTarget: 80 }), { ...quote, bookingFeePaise: undefined }],
    ["wallet without a balance", () => api.walletBalance(creds), { transactions: [] }],
    ["bookings that is not a list", () => api.listBookings(creds), { bookings: "none" }],
  ])("%s", async (_n, call, data) => {
    stub.handle(() => ok(data));
    await expect(call()).rejects.toBeInstanceOf(EvSpotUnavailableError);
  });

  it("passes a 401 on a read through as an EvSpotApiError too", async () => {
    stub.handle(() => fail(401, "UNAUTHENTICATED", "Please sign in."));
    await expect(api.walletBalance(creds)).rejects.toMatchObject({ status: 401 });
  });
});
