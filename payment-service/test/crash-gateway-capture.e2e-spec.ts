/* A gateway capture that buys the month, killed after each write. See crashWorld.ts. */
import { describe, expect, it } from "vitest";
import { HOWS, PRICE, START, SubscriptionPayment, applied, appliedCases, call, pay, recoverBy, reportKilledAt, startServer, state, stop, withOrder } from "./utils/crash-world";

describe("process killed while a gateway capture buys the month", { timeout: 60_000 }, () => {
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(appliedCases)("%s, after '%s'", async (kind, at) => {
      const o = await withOrder(kind);
      await reportKilledAt(o, at);
      await recoverBy(o, how);
      expect(await state(o)).toEqual(applied(o));
    });
  });

  it("killed before the capture is saved: no success was reported, and the repeat does it all", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "beforeCapture");
    expect((await SubscriptionPayment.findById(o.orderId))!.capturedAt).toBeUndefined();
    await recoverBy(o, "redelivery");
    expect(await state(o)).toEqual(applied(o));
  });

  it("killed after the old plan was ended, then cancelled: the old plan comes back and the card money is returned", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "previousEnded");
    const server = await startServer();
    expect(await call(server, o, "/owner/subscription/cancel")).toBe(200);
    await stop(server);
    expect(await state(o)).toMatchObject({ balance: START + PRICE, debits: 0, refunds: 1, payments: ["failed"], revenue: 0, plan: "ended", previous: "active" });
  });

  it.each(["initial", "renewal"] as const)("killed after the payment id was tied to the order, before the capture was saved (%s): the repeat uses it", async (kind) => {
    const o = await withOrder(kind);
    await reportKilledAt(o, "claimed");
    expect((await SubscriptionPayment.findById(o.orderId))!.capturedAt).toBeUndefined();
    await recoverBy(o, "redelivery");
    expect(await state(o)).toEqual(applied(o));
  });

  it("the wallet asks while a saved capture waits: the month is not charged twice", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "captured");
    const server = await startServer();
    expect(await pay(server, o)).toBe(409);
    await stop(server);
    expect(await state(o)).toEqual(applied(o));
  });
});
