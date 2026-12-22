/*
 * Closing a booking request key (POST /bookings/requests/:clientRequestId/close): the server's proof, for a client that lost
 * the answer, that no booking exists under a key and none can ever be made. Only "closed" is that proof; everything else
 * ("created", "in_progress", "unprovable") must leave a request free to finish. Throwaway MongoDB only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount, app } = await setupIntegration("evspot_idempotency_close_test");
const request = (await import("supertest")).default;
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const START = 50_000;
let keyN = 0;
const KEY = () => `close-test-key-${String(++keyN).padStart(4, "0")}-000000`;
let codes = 2300;
let stationId: string;
let slot = 0;
/** A fresh slot for each use, so tests never collide. */
const nextSlot = () => {
  const n = slot++;
  return istHour(2 + Math.floor(n / 12), 9 + (n % 12));
};

async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-CL-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const body = (d: D, startsAt: string, key: string) => ({ socCurrent: 20, socTarget: 80, stationId, carId: d.carId, startsAt, chargerIndex: 0, clientRequestId: key });
const post = (d: D, startsAt: string, key: string) => d.agent.post("/bookings").send(body(d, startsAt, key));
const close = (d: D, key: string) => d.agent.post(`/bookings/requests/${key}/close`).send({});
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;
/** Everything money and bookings: what must never be duplicated. */
async function ledger(d: D) {
  const [bal, rows, live, debits, refunds, wallet] = await Promise.all([
    balance(d.agent),
    Booking.countDocuments({ userId: d.id }),
    Booking.countDocuments({ userId: d.id, holdsSlot: true }),
    WalletTransaction.countDocuments({ userId: d.id, type: "booking" }),
    WalletTransaction.countDocuments({ userId: d.id, type: "refund" }),
    Wallet.findOne({ userId: d.id }).select("+requestHolds").lean(),
  ]);
  return { balance: bal, bookings: rows, live, debits, refunds, held: (wallet?.requestHolds ?? []).filter((h) => h.state === "held").length };
}
const record = (d: D, key: string) => BookingRequest.findOne({ userId: d.id, clientRequestId: key }).lean();

/** Holds the next call of proto[method] at its start until open(); `arrived` resolves when it gets there. */
function pauseNext<T extends object>(proto: T, method: keyof T & string) {
  const original = (proto as Record<string, (...a: unknown[]) => unknown>)[method]!;
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  let reached!: () => void;
  const arrived = new Promise<void>((r) => (reached = r));
  vi.spyOn(proto as any, method as any).mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
    reached();
    await gate;
    return await original.apply(this, args);
  } as never);
  return { arrived, open };
}

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  stationId = (
    await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId: owner.id,
      name: "Close Hub",
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    })
  ).id;
});
afterEach(() => vi.restoreAllMocks());

describe("a request that never reached the server", () => {
  it("is closed; the delayed original, arriving afterwards, is refused before any fee or booking", async () => {
    const d = await driver();
    const key = KEY();
    const res = await close(d, key);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ outcome: "closed" });
    expect(await record(d, key)).toMatchObject({ state: "closed", claims: 0 });
    const late = await post(d, nextSlot(), key);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("REQUEST_CLOSED");
    expect(await ledger(d)).toEqual({ balance: START, bookings: 0, live: 0, debits: 0, refunds: 0, held: 0 });
    expect((await close(d, key)).body.data.outcome).toBe("closed"); // repeatable
  });

  it("ten closes at once: all closed, one record", async () => {
    const d = await driver();
    const key = KEY();
    const results = await Promise.all(Array.from({ length: 10 }, () => close(d, key)));
    expect(results.every((r) => r.body.data.outcome === "closed")).toBe(true);
    expect(await BookingRequest.countDocuments({ userId: d.id, clientRequestId: key })).toBe(1);
  });
});

describe("a request that created its booking", () => {
  it("is reported as created, with the booking; nothing changes and the key still replays", async () => {
    const d = await driver();
    const key = KEY();
    const at = nextSlot();
    const made = await post(d, at, key);
    expect(made.status).toBe(201);
    const res = await close(d, key);
    expect(res.body.data.outcome).toBe("created");
    expect(res.body.data.booking).toMatchObject({ id: made.body.data.booking.id, clientRequestId: key, status: "pending" });
    expect((await record(d, key))!.state).toBe("done");
    expect((await post(d, at, key)).status).toBe(200);
    expect(await ledger(d)).toEqual({ balance: START - FEE, bookings: 1, live: 1, debits: 1, refunds: 0, held: 0 });
  });
});

describe("a request that is still being processed", () => {
  it("live lease: in_progress, nothing changed; the request then finishes and creates the booking once", async () => {
    const d = await driver();
    const key = KEY();
    const pause = pauseNext(WalletService.prototype, "payForRequest");
    const original = post(d, nextSlot(), key).then((r) => r);
    await pause.arrived;
    expect((await close(d, key)).body.data.outcome).toBe("in_progress");
    expect((await record(d, key))!.state).toBe("processing");
    pause.open();
    expect((await original).status).toBe(201);
    expect((await close(d, key)).body.data.outcome).toBe("created");
    expect(await ledger(d)).toEqual({ balance: START - FEE, bookings: 1, live: 1, debits: 1, refunds: 0, held: 0 });
  });

  it("a worker stalled past its lease: unprovable, never closed; when it resumes it still creates the booking", async () => {
    const d = await driver();
    const key = KEY();
    const pause = pauseNext(BookingRepository.prototype, "create");
    const original = post(d, nextSlot(), key).then((r) => r);
    await pause.arrived; // fee taken, about to save
    await BookingRequest.updateOne({ userId: d.id, clientRequestId: key }, { leaseUntil: new Date(Date.now() - 1000) });
    expect((await close(d, key)).body.data.outcome).toBe("unprovable");
    expect((await record(d, key))!.state).toBe("processing");
    pause.open();
    expect((await original).status).toBe(201);
    expect((await close(d, key)).body.data.outcome).toBe("created");
    expect(await ledger(d)).toMatchObject({ balance: START - FEE, bookings: 1, live: 1, debits: 1 });
  });
});

describe("a request refused for good", () => {
  it("by its only worker: closed; once the slot frees, the same request is refused, with no booking and the fee back", async () => {
    const taker = await driver();
    const d = await driver();
    const at = nextSlot();
    const takerKey = KEY();
    const held = await post(taker, at, takerKey);
    expect(held.status).toBe(201);
    const key = KEY();
    const refused = await post(d, at, key);
    expect(refused.body.code).toBe("SLOT_TAKEN");
    expect(await record(d, key)).toMatchObject({ state: "failed", claims: 1 });
    expect((await close(d, key)).body.data.outcome).toBe("closed");
    await taker.agent.patch(`/bookings/${held.body.data.booking.id}/cancel`).send({}).expect(200);
    const late = await post(d, at, key);
    expect(late.body.code).toBe("REQUEST_CLOSED");
    expect(await ledger(d)).toMatchObject({ balance: START, bookings: 0, live: 0 });
  });

  it("after more than one worker took it, or on a record from before claims were counted: unprovable, nothing changed", async () => {
    const d = await driver();
    for (const change of [{ claims: 2 }, { $unset: { claims: 1 } }]) {
      const key = KEY();
      await BookingRequest.create({
        userId: d.id,
        clientRequestId: key,
        requestHash: "x".repeat(64),
        state: "failed",
        bookingId: new (await import("mongoose")).Types.ObjectId(),
        gen: 5,
        claims: 1,
        leaseUntil: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      await BookingRequest.updateOne({ userId: d.id, clientRequestId: key }, "$unset" in change ? change : { $set: change });
      expect((await close(d, key)).body.data.outcome).toBe("unprovable");
      expect((await record(d, key))!.state).toBe("failed");
    }
  });
});

describe("races between the original request and closing", () => {
  it("a restart landing between the close's read and its update wins: the close does not close a running request", async () => {
    const d = await driver();
    const key = KEY();
    const { Types } = await import("mongoose");
    await BookingRequest.create({
      userId: d.id,
      clientRequestId: key,
      requestHash: "h".repeat(64),
      state: "failed",
      bookingId: new Types.ObjectId(),
      gen: 7,
      claims: 1,
      leaseUntil: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
    const repo = new BookingRequestRepository();
    const realFindOne = BookingRequest.findOne.bind(BookingRequest);
    vi.spyOn(BookingRequest, "findOne").mockImplementationOnce(((...args: Parameters<typeof realFindOne>) =>
      (async () => {
        const seen = await realFindOne(...args); // the close sees it failed...
        await repo.claim(d.id, key, "h".repeat(64), new Types.ObjectId(), new Date(), 60_000); // ...and a retry restarts it now
        return seen;
      })()) as never);
    const outcome = await repo.close(d.id, key, new Date());
    expect(outcome.kind).toBe("in_progress");
    expect(await record(d, key)).toMatchObject({ state: "processing", claims: 2 });
  });

  it("never both closed and booked: either the request wins (created/in_progress) or the close does (request refused)", async () => {
    for (let round = 0; round < 12; round++) {
      const d = await driver();
      const key = KEY();
      const [made, closed] = await Promise.all([post(d, nextSlot(), key), close(d, key)]);
      const outcome = closed.body.data.outcome as string;
      const l = await ledger(d);
      if (outcome === "closed") {
        expect(made.status).toBe(409);
        expect(made.body.code).toBe("REQUEST_CLOSED");
        expect(l).toEqual({ balance: START, bookings: 0, live: 0, debits: 0, refunds: 0, held: 0 });
      } else {
        expect(["created", "in_progress"]).toContain(outcome);
        expect(made.status).toBe(201);
        expect(l).toEqual({ balance: START - FEE, bookings: 1, live: 1, debits: 1, refunds: 0, held: 0 });
      }
    }
  });

  it("closing a refused request while the same request restarts it: one wins, never a booking under a closed key", async () => {
    for (let round = 0; round < 8; round++) {
      const taker = await driver();
      const d = await driver();
      const at = nextSlot();
      const held = await post(taker, at, KEY());
      const key = KEY();
      expect((await post(d, at, key)).body.code).toBe("SLOT_TAKEN");
      await taker.agent.patch(`/bookings/${held.body.data.booking.id}/cancel`).send({}).expect(200);
      const [again, closed] = await Promise.all([post(d, at, key), close(d, key)]);
      const r = await record(d, key);
      const l = await ledger(d);
      if (closed.body.data.outcome === "closed") {
        expect(again.body.code).toBe("REQUEST_CLOSED");
        expect(r!.state).toBe("closed");
        expect(l).toMatchObject({ balance: START, live: 0 });
      } else {
        expect(again.status).toBe(201);
        expect(l).toMatchObject({ balance: START - FEE, live: 1 });
      }
    }
  });
});

describe("scope and validation", () => {
  it("a key is the driver's own: another driver closing the same key changes nothing for the first", async () => {
    const a = await driver();
    const b = await driver();
    const key = KEY();
    expect((await close(b, key)).body.data.outcome).toBe("closed");
    expect((await post(a, nextSlot(), key)).status).toBe(201);
    expect((await close(a, key)).body.data.outcome).toBe("created");
  });

  it("refuses a malformed key and an unauthenticated caller", async () => {
    const d = await driver();
    expect((await close(d, "short")).status).toBe(400);
    expect((await request(app).post(`/bookings/requests/${KEY()}/close`).send({})).status).toBe(401);
  });
});
