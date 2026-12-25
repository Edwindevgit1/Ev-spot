/* Gateway money that buys nothing, killed while it is returned or kept for review. See crashWorld.ts. */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GATEWAY_SECRET,
  GatewayCaptureReview,
  HOWS,
  PRICE,
  START,
  SubscriptionPayment,
  expectKilled,
  recoverBy,
  report,
  reportKilledAt,
  startServer,
  state,
  stop,
  withOrder,
  type Owner,
  type Server,
  applied,
  oneOfEach,
} from "./utils/crash-world";

describe("process killed while a capture that buys nothing is returned", { timeout: 60_000 }, () => {
  /** The wallet bought the month and kept it; the card money is in the wallet as well, once. */
  const returned = (o: Owner) => ({ ...oneOfEach(o), balance: START, refunds: 1, payments: ["failed", "paid"] });
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(["captured", "refused", "refundCredited", "refundLine", "failed"])("after '%s'", async (at) => {
      const o = await withOrder("initial", true);
      await reportKilledAt(o, at);
      await recoverBy(o, how);
      expect(await state(o)).toEqual(returned(o));
      expect((await SubscriptionPayment.findById(o.orderId))!.returnedAt).toBeInstanceOf(Date);
    });
  });
});

describe("process killed while a second capture on a paid order is returned", { timeout: 60_000 }, () => {
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(["extraNoted", "refundCredited", "refundLine", "extraReturned"])("after '%s'", async (at) => {
      const o = await withOrder("initial");
      const server = await startServer();
      expect(await report(server, o.orderId)).toBe(200);
      await stop(server);
      await reportKilledAt(o, at, "pay_second_" + o.orderId);
      await recoverBy(o, how, "pay_second_" + o.orderId);
      // One month from the first capture; the second is in the wallet, once.
      expect(await state(o)).toEqual({ ...applied(o), balance: START + PRICE, refunds: 1 });
      expect((await SubscriptionPayment.findById(o.orderId))!.extraCaptures!.map((e) => !!e.returnedAt)).toEqual([true]);
    });
  });
});

describe("process killed while keeping a capture that matches nothing", { timeout: 60_000 }, () => {
  it.each(["beforeReview", "reviewed"])("after '%s': no success was reported, and the repeat leaves one row", async (at) => {
    const event = { event: "payment.captured", orderId: `order_lost_${at}`, paymentId: `pay_lost_${at}`, amount: 1234, currency: "INR" };
    const body = JSON.stringify(event);
    const send = (s: Server) =>
      fetch(`${s.base}/webhooks/payments`, { method: "POST", headers: { "content-type": "application/json", "x-signature": createHmac("sha256", GATEWAY_SECRET).update(body).digest("hex") }, body })
        .then((r) => r.status)
        .catch(() => "died" as const);
    const first = await startServer({ crashAt: at });
    expect(await send(first)).toBe("died");
    await expectKilled(first, at);
    expect(await GatewayCaptureReview.countDocuments({ orderId: event.orderId })).toBe(at === "reviewed" ? 1 : 0);
    const second = await startServer();
    expect(await send(second)).toBe(200);
    await stop(second);
    expect(await GatewayCaptureReview.countDocuments({ orderId: event.orderId })).toBe(1);
  });
});
