/*
 * How the three kinds of failure reach the booking steps. This decides whether money held for a booking is given back
 * (the other service refused) or kept and tried again (anything else).
 */
import { ConfigService } from "@nestjs/config";
import { EJSON, ObjectId } from "bson";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AllConfigType } from "../config/config.type";
import { AppError } from "../utils/app-error";
import { HttpCarClient } from "./car/http-car.client";
import { HttpCommissionClient } from "./commission/http-commission.client";
import { CoreUnavailableError, OperationClient } from "./operation.client";
import { HttpStationClient } from "./station/http-station.client";
import { HttpSubscriptionClient } from "./subscription/http-subscription.client";
import type { UserClient } from "./user/user.client";
import { HttpWalletClient } from "./wallet/http-wallet.client";
import type { WalletClient } from "./wallet/wallet.client";

const config = new ConfigService<AllConfigType>({
  clients: {
    walletServiceUrl: "http://wallet.test",
    paymentServiceUrl: "http://payment.test",
    subscriptionServiceUrl: "http://subscription.test",
    stationServiceUrl: "http://station.test",
    userServiceUrl: "http://user.test",
    notificationServiceUrl: "http://notification.test",
    internalServiceKey: "key",
  },
});
const wallet: WalletClient = new HttpWalletClient(config);
const commission = new HttpCommissionClient(config);
const subscriptions = new HttpSubscriptionClient(config);
const stations = new HttpStationClient(config);
const car = vi.fn();
const cars = new HttpCarClient({ car } as unknown as UserClient);

const answers = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(typeof body === "string" ? body : EJSON.stringify(body as object, { relaxed: true }), { status }));
const failureOf = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: unknown) => e as Error,
  );
const failure = () => failureOf(wallet.requestHoldState("u", "k"));

afterEach(() => vi.restoreAllMocks());

describe("the clients of the other services", () => {
  const session = { _id: new ObjectId(), stationId: new ObjectId(), userId: new ObjectId() };
  it.each<[string, () => Promise<unknown>, string]>([
    ["wallet.requestHoldState", () => wallet.requestHoldState("u", "k"), "http://wallet.test/internal/wallet/requestHoldState"],
    ["wallet.openHolds", () => wallet.openHolds(), "http://wallet.test/internal/wallet/openHolds"],
    ["wallet.dueHolds", async () => await wallet.dueHolds(new Date(), new Date()), "http://wallet.test/internal/wallet/dueHolds"],
    ["commission.split", () => commission.split(session, 100), "http://payment.test/internal/payment/commission.split"],
    ["subscriptions.ownerHasLiveSubscription", () => subscriptions.ownerSubscribed("o"), "http://subscription.test/internal/subscription/subscriptions.ownerHasLiveSubscription"],
    ["stations.findByOwner", () => stations.findByOwner("o"), "http://station.test/internal/station/stations.findByOwner"],
    ["stations.findApprovedByIds", () => stations.findApprovedByIds(["s"]), "http://station.test/internal/station/stations.findApprovedByIds"],
  ])("ask %s of the service that holds it", async (_operation, ask, address) => {
    const fetched = answers({ ok: true, result: [] });
    await ask();
    expect(fetched.mock.lastCall![0]).toBe(address);
    expect(fetched.mock.lastCall![1]!.headers).toMatchObject({ "x-evspot-service-key": "key" });
  });

  it("send arguments by position, so one left out stays left out, with ids and times kept", async () => {
    const fetched = answers({ ok: true, result: null });
    const id = new ObjectId();
    const at = new Date("2030-01-02T03:04:05Z");
    await new OperationClient("station service", (o) => `http://station.test/internal/station/${o}`, "key").call("stations.example", id, undefined, at, { note: "x", bookingId: undefined });
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe("http://station.test/internal/station/stations.example");
    const sent = EJSON.parse(init!.body as string, { relaxed: true }) as { count: number; args: Record<string, unknown> };
    expect(sent.count).toBe(4);
    expect(Object.keys(sent.args)).toEqual(["0", "2", "3"]);
    expect(Object.keys(sent.args["3"] as object)).toEqual(["note"]);
    expect(sent.args["0"]).toEqual(id);
    expect(sent.args["2"]).toEqual(at);
  });

  it("give a car and a station the ids a stored document has", async () => {
    const [userId, carId] = [new ObjectId(), new ObjectId()];
    car.mockResolvedValueOnce({ id: carId.toString(), nickname: "Kona", connectorType: "CCS2" });
    const found = await cars.findOwned(userId.toString(), carId.toString());
    expect(car).toHaveBeenLastCalledWith(userId.toString(), carId.toString());
    expect(found).toMatchObject({ id: carId.toString(), _id: carId, userId, nickname: "Kona" });
    car.mockResolvedValueOnce(null);
    expect(await cars.findOwned(userId.toString(), carId.toString())).toBeNull();
    // Ids that cannot be a record are not asked about.
    car.mockClear();
    expect(await cars.findOwned("u", "c")).toBeNull();
    expect(car).not.toHaveBeenCalled();
    answers({ ok: true, result: null });
    expect(await stations.findApprovedById("s")).toBeNull();
    const stationId = new ObjectId();
    answers({ ok: true, result: { _id: stationId, name: "Kochi Hub" } });
    expect(await stations.findApprovedById("s")).toMatchObject({ _id: stationId, id: stationId.toString() });
  });

  it("say a car could not be read, rather than refusing, when the user service does not answer", async () => {
    car.mockRejectedValueOnce(new AppError("This is not available right now.", 503, "UPSTREAM_UNAVAILABLE"));
    const e = await failureOf(cars.findOwned(new ObjectId().toString(), new ObjectId().toString()));
    expect(e).toBeInstanceOf(CoreUnavailableError);
    expect(e).not.toBeInstanceOf(AppError);
  });

  it("turn a refusal into an AppError with its status and code", async () => {
    answers({ ok: false, error: { status: 402, code: "INSUFFICIENT_BALANCE", message: "Not enough money" } });
    const e = await failure();
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ statusCode: 402, code: "INSUFFICIENT_BALANCE", message: "Not enough money" });
  });

  it("give a fault over there as an ordinary error carrying its description", async () => {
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
  ])("say the service is unavailable for %s", async (_case, arrange) => {
    arrange();
    const e = await failure();
    expect(e).toBeInstanceOf(CoreUnavailableError);
    expect(e).not.toBeInstanceOf(AppError);
  });

  it("never move money without a key over the network", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    await expect(wallet.pay("u", 1, undefined)).rejects.toThrow(/no key/);
    await expect(wallet.refund("u", 1, undefined)).rejects.toThrow(/no key/);
    await expect(wallet.earn("u", 1, undefined)).rejects.toThrow(/no key/);
    expect(fetched).not.toHaveBeenCalled();
  });
});
