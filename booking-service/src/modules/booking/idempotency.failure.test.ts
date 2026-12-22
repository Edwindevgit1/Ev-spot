/*
 * Crash and concurrency safety of keyed bookings (POST /bookings with a clientRequestId), over HTTP against a throwaway MongoDB.
 *
 * A "crash" is simulated by making one step throw and also switching off the cleanup that would have run after it, so the
 * database is left exactly as a dead process would leave it. Each test then retries with the same key and checks the
 * promises: the ₹30 fee is taken once, never left taken without a booking, and every retry converges on one booking.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount } = await setupIntegration("evspot_idempotency_failure_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const SOC = { socCurrent: 20, socTarget: 80 };
const KEY = (n: string) => `fail-test-key-${n}-0000000000`;

let codes = 900;
let stationId: string;

async function driver(topupRupees = 500) {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-FL-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  if (topupRupees > 0) await agent.post("/wallet/topup").send({ amountRupees: topupRupees }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const body = (d: D, startsAt: string, extra: Record<string, unknown> = {}) => ({ ...SOC, stationId, carId: d.carId, startsAt, chargerIndex: 0, ...extra });
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;
const bookings = (id: string) => Booking.countDocuments({ userId: id });
const lines = (id: string, type: "booking" | "refund", key?: string) => WalletTransaction.countDocuments({ userId: id, type, ...(key ? { requestKey: key } : {}), requestKey: { $exists: true } });
/** The keys whose fee is held right now (not settled, not given back). */
const heldKeys = async (id: string) => ((await Wallet.findOne({ userId: id }).select("+requestHolds").lean())?.requestHolds ?? []).filter((h) => h.state === "held").map((h) => h.key);
/** Requests still open or done; a refused one is kept as "failed" (so a stale worker cannot find the key unused). */
const claims = (id: string) => BookingRequest.countDocuments({ userId: id, state: { $ne: "failed" } });
/** Lets a claim that nobody is carrying out any more be taken over: as if its lease had run out. */
const expireLease = (id: string) => BookingRequest.updateMany({ userId: id }, { leaseUntil: new Date(Date.now() - 1000) });

const crash = (message = "simulated crash") => new Error(message);
/** The process dies after the fee was taken and before the booking is saved: nothing after that point runs. */
const crashBeforeInsert = () => {
  vi.spyOn(BookingRepository.prototype, "create").mockRejectedValueOnce(crash());
  vi.spyOn(WalletService.prototype, "refundForRequest").mockRejectedValueOnce(crash("died during cleanup"));
};

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  const s = await Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId: owner.id,
    name: "Failure Hub",
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [
      { type: "CCS2", powerKw: 60 },
      { type: "CCS2", powerKw: 30 },
    ],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  stationId = s.id;
});
afterEach(() => vi.restoreAllMocks());

describe("a crash after the fee is taken and before the booking is saved", () => {
  it("leaves the fee noted as held; the same key then finishes the booking with ONE fee in total", async () => {
    const d = await driver();
    const req = body(d, istHour(3, 9), { clientRequestId: KEY("crash-1") });
    crashBeforeInsert();
    const first = await d.agent.post("/bookings").send(req);
    expect(first.status).toBe(500);
    // The state a dead process leaves: fee taken, noted, no booking.
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await heldKeys(d.id)).toEqual([KEY("crash-1")]);
    expect(await bookings(d.id)).toBe(0);

    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(201);
    expect(retry.body.data.replayed).toBe(false);
    expect(await balance(d.agent)).toBe(50_000 - FEE); // not 50_000 - 2 * FEE
    expect(await bookings(d.id)).toBe(1);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await lines(d.id, "refund")).toBe(0);
    expect(await heldKeys(d.id)).toEqual([]);
    // The booking points at the one debit line.
    const line = await WalletTransaction.findOne({ userId: d.id, type: "booking" });
    expect((await Booking.findOne({ userId: d.id }))?.paymentTransactionId).toBe(line!.id);
  });

  it("when the process is really dead (its claim is still open), a retry is told to wait; after the lease ends it finishes with one fee", async () => {
    const d = await driver();
    const req = body(d, istHour(3, 10), { clientRequestId: KEY("crash-2") });
    crashBeforeInsert();
    vi.spyOn(BookingRequestRepository.prototype, "abandon").mockResolvedValue(false); // a dead process abandons nothing
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);

    const early = await d.agent.post("/bookings").send(req);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("REQUEST_IN_PROGRESS");
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await bookings(d.id)).toBe(0);

    await expireLease(d.id);
    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(201);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await bookings(d.id)).toBe(1);
    expect(await lines(d.id, "booking")).toBe(1);
  });

  it("a crash between taking the fee and writing its history line is repaired by the retry (one fee, one line)", async () => {
    const d = await driver();
    const req = body(d, istHour(3, 11), { clientRequestId: KEY("crash-3") });
    vi.spyOn(WalletRepository.prototype, "recordOnce").mockRejectedValueOnce(crash("died before the history line"));
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(0);

    expect((await d.agent.post("/bookings").send(req)).status).toBe(201);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await bookings(d.id)).toBe(1);
  });

  it("a crash after the booking is saved but before it is marked done still replays the one booking, with one fee", async () => {
    const d = await driver();
    const req = body(d, istHour(3, 12), { clientRequestId: KEY("lost") });
    vi.spyOn(BookingRequestRepository.prototype, "complete").mockRejectedValueOnce(crash());
    vi.spyOn(WalletService.prototype, "settleRequest").mockRejectedValueOnce(crash());
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500); // the driver may never see this answer

    const lostResponseRetry = await d.agent.post("/bookings").send(req);
    expect(lostResponseRetry.status).toBe(200);
    expect(lostResponseRetry.body.data.replayed).toBe(true);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await bookings(d.id)).toBe(1);
  });

  it("when the station stops being bookable before the retry, the held fee is given back and the key is freed", async () => {
    const owner = await createAccount({ role: "owner" });
    const s = await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId: owner.id,
      name: "Closing Hub",
      address: "Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    });
    const d = await driver();
    const req = { ...body(d, istHour(3, 13), { clientRequestId: KEY("closing") }), stationId: s.id };
    crashBeforeInsert();
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
    expect(await balance(d.agent)).toBe(50_000 - FEE);

    await Station.updateOne({ _id: s._id }, { blocked: true });
    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(404);
    expect(await balance(d.agent)).toBe(50_000);
    expect(await heldKeys(d.id)).toEqual([]);
    expect(await bookings(d.id)).toBe(0);
    expect(await claims(d.id)).toBe(0);
    expect(await lines(d.id, "refund")).toBe(1);
  });
});

describe("concurrent identical requests", () => {
  it("take the fee once and never refund, even when the wallet covers only one fee (no wrong INSUFFICIENT_BALANCE)", async () => {
    const d = await driver(30); // exactly ₹30
    const req = body(d, istHour(4, 9), { clientRequestId: KEY("race-exact") });
    const results = await Promise.all(Array.from({ length: 10 }, () => d.agent.post("/bookings").send(req)));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.every((c) => c === 201 || c === 200 || c === 409)).toBe(true);
    expect(results.some((r) => r.body.code === "INSUFFICIENT_BALANCE")).toBe(false);
    // Any "still in progress" answer converges on the same booking when repeated.
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe("REQUEST_IN_PROGRESS");
    const again = await d.agent.post("/bookings").send(req);
    expect(again.status).toBe(200);
    expect(await balance(d.agent)).toBe(0);
    expect(await bookings(d.id)).toBe(1);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await lines(d.id, "refund")).toBe(0); // no multiple debits followed by multiple refunds
    expect(await heldKeys(d.id)).toEqual([]);
  });

  it("with plenty of money: still one debit line, zero refund lines", async () => {
    const d = await driver();
    const req = body(d, istHour(4, 10), { clientRequestId: KEY("race-rich") });
    await Promise.all(Array.from({ length: 12 }, () => d.agent.post("/bookings").send(req)));
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await lines(d.id, "refund")).toBe(0);
    expect(await bookings(d.id)).toBe(1);
  });
});

describe("a failure while giving the fee back", () => {
  it("keeps the fee held (not lost) and the retry finishes the refund once, ending with the right answer", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 14);
    await taker.agent.post("/bookings").send(body(taker, at)).expect(201); // holds the charger slot
    const req = body(d, at, { clientRequestId: KEY("refund-fail") });
    vi.spyOn(WalletService.prototype, "refundForRequest").mockRejectedValueOnce(crash("refund failed"));
    const first = await d.agent.post("/bookings").send(req);
    expect(first.status).toBe(500);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await heldKeys(d.id)).toEqual([KEY("refund-fail")]);

    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe("SLOT_TAKEN");
    expect(await balance(d.agent)).toBe(50_000);
    expect(await heldKeys(d.id)).toEqual([]);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await lines(d.id, "refund")).toBe(1);
    expect(await bookings(d.id)).toBe(0);
    expect(await claims(d.id)).toBe(0);
  });

  it("if the slot frees up before the retry, the held fee pays for the booking: no second fee, no refund", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 15);
    const takerBooking = await taker.agent.post("/bookings").send(body(taker, at));
    const req = body(d, at, { clientRequestId: KEY("refund-fail-2") });
    vi.spyOn(WalletService.prototype, "refundForRequest").mockRejectedValueOnce(crash("refund failed"));
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
    await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200);

    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(201);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(1);
    expect(await lines(d.id, "refund")).toBe(0);
    expect(await heldKeys(d.id)).toEqual([]);
  });

  it("a crash after the money came back but before its history line leaves the balance right and the retry safe", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 16);
    await taker.agent.post("/bookings").send(body(taker, at)).expect(201);
    const req = body(d, at, { clientRequestId: KEY("refund-line") });
    const original = WalletRepository.prototype.recordOnce;
    let failed = false;
    vi.spyOn(WalletRepository.prototype, "recordOnce").mockImplementation(async function (this: InstanceType<typeof WalletRepository>, data) {
      if (data.type === "refund" && !failed) {
        failed = true;
        throw crash("died before the refund line");
      }
      return await original.call(this, data);
    });
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
    expect(await balance(d.agent)).toBe(50_000); // the money is back
    expect(await heldKeys(d.id)).toEqual([]); // and cannot be given back a second time

    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe("SLOT_TAKEN");
    expect(await balance(d.agent)).toBe(50_000); // one fee out and in again, nothing extra
    expect(await bookings(d.id)).toBe(0);
  });
});

describe("the key's rules still hold after a failure", () => {
  it("refuses the same key with different details while a fee is held, and leaves the held fee alone; the right request then finishes", async () => {
    const d = await driver();
    const req = body(d, istHour(3, 17), { clientRequestId: KEY("mismatch-held") });
    crashBeforeInsert();
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);

    const other = await d.agent.post("/bookings").send({ ...req, startsAt: istHour(3, 18) });
    expect(other.status).toBe(409);
    expect(other.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await heldKeys(d.id)).toEqual([KEY("mismatch-held")]);
    expect(await bookings(d.id)).toBe(0);

    expect((await d.agent.post("/bookings").send(req)).status).toBe(201);
    expect(await balance(d.agent)).toBe(50_000 - FEE);
    expect(await lines(d.id, "booking")).toBe(1);
  });

  it("keeps one driver's crashed request away from another driver using the same key", async () => {
    const a = await driver();
    const b = await driver();
    const at = istHour(3, 19);
    crashBeforeInsert();
    expect((await a.agent.post("/bookings").send(body(a, at, { clientRequestId: KEY("shared-fail") }))).status).toBe(500);
    // B, same key, different car and charger: unaffected by A's open request and held fee.
    const rb = await b.agent.post("/bookings").send({ ...body(b, at, { clientRequestId: KEY("shared-fail") }), chargerIndex: 1 });
    expect(rb.status).toBe(201);
    expect(await balance(b.agent)).toBe(50_000 - FEE);
    expect(await heldKeys(b.id)).toEqual([]);
    // A's retry completes on its own terms, with one fee.
    expect((await a.agent.post("/bookings").send(body(a, at, { clientRequestId: KEY("shared-fail") }))).status).toBe(201);
    expect(await balance(a.agent)).toBe(50_000 - FEE);
    expect(await lines(a.id, "booking")).toBe(1);
    expect(await lines(b.id, "booking")).toBe(1);
  });
});

describe("the wallet and claim building blocks, directly", () => {
  it("holdForRequest takes the fee once however many calls arrive together; releaseForRequest gives it back once", async () => {
    const d = await driver(0);
    const repo = new WalletRepository();
    await repo.credit(d.id, 10_000);
    const holds = await Promise.all(Array.from({ length: 20 }, () => repo.holdForRequest(d.id, FEE, KEY("repo-hold"), 1)));
    expect(holds.filter((h) => h.status === "held")).toHaveLength(1);
    expect(holds.filter((h) => h.status === "already_held")).toHaveLength(19);
    expect(await repo.balanceOf(d.id)).toBe(10_000 - FEE);

    const releases = await Promise.all(Array.from({ length: 20 }, () => repo.releaseForRequest(d.id, FEE, KEY("repo-hold"), 1)));
    expect(releases.filter(Boolean)).toHaveLength(1);
    expect(await repo.balanceOf(d.id)).toBe(10_000);
    expect(await repo.releaseForRequest(d.id, FEE, KEY("repo-hold"), 1)).toBeNull();
  });

  it("holdForRequest refuses (and notes nothing) when the balance is short, but still recognises a fee already held", async () => {
    const d = await driver(0);
    const repo = new WalletRepository();
    await repo.credit(d.id, FEE);
    expect((await repo.holdForRequest(d.id, FEE, KEY("short-1"), 1)).status).toBe("held");
    expect((await repo.holdForRequest(d.id, FEE, KEY("short-1"), 1)).status).toBe("already_held"); // balance is 0 now
    expect((await repo.holdForRequest(d.id, FEE, KEY("short-2"), 1)).status).toBe("insufficient");
    expect(await heldKeys(d.id)).toEqual([KEY("short-1")]);
  });

  it("claim lets exactly one of many requests own a key, and exactly one take it over once its lease ends", async () => {
    const d = await driver(0);
    const repo = new BookingRequestRepository();
    const { Types } = await import("mongoose");
    const claim = () => repo.claim(d.id, KEY("claim"), "h".repeat(64), new Types.ObjectId(), new Date(), 60_000);
    const first = await Promise.all(Array.from({ length: 10 }, claim));
    expect(first.filter((c) => c.kind === "owned")).toHaveLength(1);
    expect(first.filter((c) => c.kind === "in_progress")).toHaveLength(9);

    await expireLease(d.id);
    const second = await Promise.all(Array.from({ length: 10 }, claim));
    expect(second.filter((c) => c.kind === "owned")).toHaveLength(1);
    // The booking id is the one fixed by the very first request, whoever takes over.
    const owned = second.find((c) => c.kind === "owned") as Extract<(typeof second)[number], { kind: "owned" }>;
    const firstOwned = first.find((c) => c.kind === "owned") as typeof owned;
    expect(owned.bookingId.toString()).toBe(firstOwned.bookingId.toString());
    expect(owned.gen).toBe(firstOwned.gen + 1);

    // A worker that lost its lease can no longer finish, fail or abandon the new owner's request.
    expect(await repo.complete(d.id, KEY("claim"), firstOwned.gen)).toBe(false);
    expect(await repo.fail(d.id, KEY("claim"), firstOwned.gen)).toBe(false);
    expect(await BookingRequest.countDocuments({ userId: d.id, state: "processing" })).toBe(1);

    const other = await repo.claim(d.id, KEY("claim"), "x".repeat(64), new Types.ObjectId(), new Date(), 60_000);
    expect(other.kind).toBe("mismatch");
    expect(await repo.complete(d.id, KEY("claim"), owned.gen)).toBe(true);
    expect((await claim()).kind).toBe("done");
  });
});
