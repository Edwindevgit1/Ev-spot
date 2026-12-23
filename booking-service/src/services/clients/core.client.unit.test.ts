/*
 * How the three kinds of failure reach the booking steps. This decides whether money held for a booking is given back
 * (the server refused) or kept and tried again (anything else).
 */
import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/shared/errors/AppError";
import { CoreClient, CoreUnavailableError } from "./core.client";

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const core = new CoreClient("http://server.test", "key", "http://wallet.test", "http://payment.test", "http://subscription.test");
const answers = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(typeof body === "string" ? body : EJSON.stringify(body as object, { relaxed: true }), { status }));
const failure = () =>
  core.wallet.requestHoldState("u", "k").then(
    () => null,
    (e: unknown) => e as Error,
  );

afterEach(() => vi.restoreAllMocks());

describe("CoreClient", () => {
  it("asks each service for what is its own", async () => {
    for (const [operation, url] of [
      ["wallet.pay", "http://wallet.test/internal/wallet/pay"],
      ["wallet.dueHolds", "http://server.test/internal/core/wallet.dueHolds"],
      ["commission.split", "http://payment.test/internal/payment/commission.split"],
      ["subscriptions.ownerHasLiveSubscription", "http://subscription.test/internal/subscription/subscriptions.ownerHasLiveSubscription"],
      ["stations.findByOwner", "http://server.test/internal/core/stations.findByOwner"],
    ]) {
      const fetched = answers({ ok: true, result: null });
      await core.call(operation!);
      expect(fetched.mock.lastCall![0]).toBe(url);
    }
  });

  it("sends arguments by position, so one left out stays left out, with ids and times kept", async () => {
    const fetched = answers({ ok: true, result: null });
    const id = new ObjectId();
    const at = new Date("2030-01-02T03:04:05Z");
    await core.call("cars.example", id, undefined, at, { note: "x", bookingId: undefined });
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe("http://server.test/internal/core/cars.example");
    const sent = EJSON.parse(init!.body as string, { relaxed: true }) as { count: number; args: Record<string, unknown> };
    expect(sent.count).toBe(4);
    expect(Object.keys(sent.args)).toEqual(["0", "2", "3"]);
    expect(Object.keys(sent.args["3"] as object)).toEqual(["note"]);
    expect(sent.args["0"]).toEqual(id);
    expect(sent.args["2"]).toEqual(at);
  });

  it.each([
    ["wallet.requestHoldState", "http://wallet.test/internal/wallet/requestHoldState"],
    ["wallet.openHolds", "http://wallet.test/internal/wallet/openHolds"],
    // Which held fees are older than this service is known to the server, so it lists them.
    ["wallet.dueHolds", "http://server.test/internal/core/wallet.dueHolds"],
    ["cars.findOwned", "http://server.test/internal/core/cars.findOwned"],
  ])("asks %s of the service that holds it", async (operation, address) => {
    const fetched = answers({ ok: true, result: null });
    await core.call(operation);
    expect(fetched.mock.calls[0]![0]).toBe(address);
  });

  it("gives a car and a station the id string a stored document has", async () => {
    const _id = new ObjectId();
    answers({ ok: true, result: { _id, nickname: "Kona" } });
    expect(await core.cars.findOwned("u", "c")).toMatchObject({ id: _id.toString() });
    answers({ ok: true, result: null });
    expect(await core.stations.findApprovedById("s")).toBeNull();
  });

  it("turns a refusal into an AppError with its status and code", async () => {
    answers({ ok: false, error: { status: 402, message: "Not enough money" } });
    const e = await failure();
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ statusCode: 402, message: "Not enough money" });
  });

  it("gives a fault on the server as an ordinary error carrying its description", async () => {
    answers({ ok: false, fault: { name: "MongoServerError", code: 11000, codeName: "DuplicateKey", message: "E11000 <details>" } });
    const e = await failure();
    expect(e).not.toBeInstanceOf(AppError);
    expect(e).not.toBeInstanceOf(CoreUnavailableError);
    expect(e).toMatchObject({ name: "MongoServerError", code: 11000, codeName: "DuplicateKey", message: "E11000 <details>" });
  });

  it.each([
    ["an error status", () => answers("nope", 500)],
    ["an unreadable answer", () => answers("<html>")],
    ["an answer of the wrong shape", () => answers({ ok: false })],
    ["no connection", () => vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"))],
  ])("says the service is unavailable for %s", async (_case, arrange) => {
    arrange();
    const e = await failure();
    expect(e).toBeInstanceOf(CoreUnavailableError);
    expect(e).not.toBeInstanceOf(AppError);
  });

  it("never moves money without a key over the network", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    await expect(core.wallet.pay("u", 1, undefined)).rejects.toThrow(/no key/);
    await expect(core.wallet.refund("u", 1, undefined)).rejects.toThrow(/no key/);
    await expect(core.wallet.earn("u", 1, undefined)).rejects.toThrow(/no key/);
    expect(fetched).not.toHaveBeenCalled();
  });
});
