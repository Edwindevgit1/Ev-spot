/*
 * Unit tests for subscription maths, payment signatures and commission. No database: repositories are mocks.
 * The basic commission and month examples are in subscription.test.ts; these add the edge cases.
 */
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { AppError } from "../errors/AppError";
import { CommissionService, commissionFor } from "../services/subscription/commission.service";
import { SignedPaymentGateway } from "../services/subscription/paymentGateway";
import { addMonth, SubscriptionService } from "../services/subscription/subscription.service";

const id = () => new mongoose.Types.ObjectId();
const DAY_MS = 24 * 60 * 60 * 1000;

describe("addMonth: subscription expiry", () => {
  it("clamps to the last day of February in a leap year", () => {
    expect(addMonth(new Date("2028-01-31T00:00:00Z")).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addMonth(new Date("2028-01-29T00:00:00Z")).toISOString()).toBe("2028-02-29T00:00:00.000Z");
  });

  it("clamps the 31st to the 30th in a 30-day month", () => {
    expect(addMonth(new Date("2026-03-31T08:00:00Z")).toISOString()).toBe("2026-04-30T08:00:00.000Z");
  });

  it("keeps the time of day, and does not change the date it was given", () => {
    const start = new Date("2026-06-15T13:45:30.123Z");
    expect(addMonth(start).toISOString()).toBe("2026-07-15T13:45:30.123Z");
    expect(start.toISOString()).toBe("2026-06-15T13:45:30.123Z");
  });

  it("does not drift: a month after a clamped date stays on that day", () => {
    const feb = addMonth(new Date("2026-01-31T00:00:00Z"));
    expect(addMonth(feb).toISOString()).toBe("2026-03-28T00:00:00.000Z");
  });
});

describe("commissionFor: edge cases", () => {
  it("is zero at 0% and the whole amount at 100%", () => {
    expect(commissionFor(25_200, 0)).toBe(0);
    expect(commissionFor(25_200, 100)).toBe(25_200);
  });

  it("never takes more than the amount, even with a bad percentage", () => {
    expect(commissionFor(1_000, 150)).toBe(1_000);
  });

  it("is zero on a zero amount", () => {
    expect(commissionFor(0, 10)).toBe(0);
  });
});

describe("SignedPaymentGateway: payment signatures", () => {
  const gateway = new SignedPaymentGateway("a-test-secret-that-is-long");

  it("accepts the signature of a genuine checkout result", () => {
    const signature = gateway.sign("order_1", "pay_1");
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(gateway.verifyPayment("order_1", "pay_1", signature)).toBe(true);
  });

  it("refuses a signature for another order or payment, or one that was tampered with", () => {
    const signature = gateway.sign("order_1", "pay_1");
    expect(gateway.verifyPayment("order_2", "pay_1", signature)).toBe(false);
    expect(gateway.verifyPayment("order_1", "pay_2", signature)).toBe(false);
    expect(
      gateway.verifyPayment(
        "order_1",
        "pay_1",
        signature.replace(/.$/, (c) => (c === "0" ? "1" : "0")),
      ),
    ).toBe(false);
    expect(gateway.verifyPayment("order_1", "pay_1", "")).toBe(false);
  });

  it("refuses a signature made with another secret", () => {
    const other = new SignedPaymentGateway("some-other-secret-entirely");
    expect(gateway.verifyPayment("order_1", "pay_1", other.sign("order_1", "pay_1"))).toBe(false);
  });

  it("checks a webhook signature over the exact raw body", () => {
    const body = JSON.stringify({ event: "payment.captured", orderId: "order_1", paymentId: "pay_1" });
    // The HMAC a real gateway would send, computed here independently of the class under test.
    const signature = createHmac("sha256", "a-test-secret-that-is-long").update(body).digest("hex");
    expect(gateway.verifyWebhook(body, signature)).toBe(true);
    expect(gateway.verifyWebhook(Buffer.from(body), signature)).toBe(true);
    // One changed byte (a different amount, a different order) breaks it.
    expect(gateway.verifyWebhook(body.replace("order_1", "order_9"), signature)).toBe(false);
  });

  it("accepts nothing when no secret is configured, rather than trusting unsigned payments", () => {
    const unconfigured = new SignedPaymentGateway();
    expect(unconfigured.configured).toBe(false);
    expect(unconfigured.verifyPayment("order_1", "pay_1", unconfigured.sign("order_1", "pay_1"))).toBe(false);
    expect(unconfigured.verifyWebhook("{}", "anything")).toBe(false);
  });

  it("issues a fresh order id each time", async () => {
    const a = await gateway.createOrder(49_900, "sub_1");
    const b = await gateway.createOrder(49_900, "sub_1");
    expect(a.orderId).toMatch(/^order_[a-f0-9]{20}$/);
    expect(a.orderId).not.toBe(b.orderId);
  });
});

describe("CommissionService: the platform's share of a charging payment", () => {
  function make() {
    const repo = {
      findByStatus: vi.fn(),
      createCommission: vi.fn(async (data: Record<string, unknown>): Promise<object | null> => ({ _id: id(), ...data })),
      findCommissionByBooking: vi.fn(),
      updateCommission: vi.fn(),
    };
    return { repo, service: new CommissionService(repo as never) };
  }
  const booking = () => ({ _id: id(), ownerId: id(), stationId: id(), userId: id() });

  it("takes nothing from an owner on the fixed plan, or with no plan", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue({ _id: id(), planType: "fixed", pricing: { monthlyAmountPaise: 49_900 } });
    expect(await service.split(booking(), 25_200)).toEqual({ netPaise: 25_200, record: null, alreadyProcessed: false });

    repo.findByStatus.mockResolvedValue(null);
    expect(await service.split(booking(), 25_200)).toEqual({ netPaise: 25_200, record: null, alreadyProcessed: false });
    expect(repo.createCommission).not.toHaveBeenCalled();
  });

  it("records the commission at the owner's accepted percentage and returns the net", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue({ _id: id(), planType: "commission", pricing: { commissionPercent: 10 } });

    const split = await service.split(booking(), 25_200);

    expect(split.netPaise).toBe(22_680);
    expect(repo.createCommission).toHaveBeenCalledWith(expect.objectContaining({ grossPaise: 25_200, commissionPercent: 10, commissionPaise: 2_520, ownerNetPaise: 22_680, status: "accrued" }));
  });

  it("reports a booking that was already processed, so the owner is not credited twice", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue({ _id: id(), planType: "commission", pricing: { commissionPercent: 10 } });
    repo.createCommission.mockResolvedValue(null); // the unique index refused a second record

    expect(await service.split(booking(), 25_200)).toEqual({ netPaise: 0, record: null, alreadyProcessed: true });
  });

  it("skips the database for a zero amount or a booking with no owner", async () => {
    const { service, repo } = make();
    expect((await service.split(booking(), 0)).netPaise).toBe(0);
    expect((await service.split({ ...booking(), ownerId: undefined }, 500)).netPaise).toBe(500);
    expect(repo.findByStatus).not.toHaveBeenCalled();
  });

  it("shrinks the commission in proportion to a partial refund, and reverses it on a full refund", async () => {
    const { service, repo } = make();
    const record = { _id: id(), grossPaise: 10_000, refundedPaise: 0, originalCommissionPaise: 1_000, commissionPaise: 1_000, ownerNetPaise: 9_000 };
    repo.findCommissionByBooking.mockResolvedValue(record);
    repo.updateCommission.mockImplementation(async (_id: unknown, _expected: unknown, set: object) => ({ ...record, ...set }));

    const half = await service.adjustForRefund(id(), 5_000);
    expect(repo.updateCommission).toHaveBeenLastCalledWith(record._id, 0, { refundedPaise: 5_000, commissionPaise: 500, ownerNetPaise: 4_500, status: "partially_refunded" }, expect.anything());
    expect(half?.ownerNetDeltaPaise).toBe(-4_500);

    await service.adjustForRefund(id(), 10_000);
    expect(repo.updateCommission).toHaveBeenLastCalledWith(record._id, 0, expect.objectContaining({ commissionPaise: 0, ownerNetPaise: 0, status: "reversed" }), expect.anything());
  });

  it("never refunds more than is left, and does nothing for a negative refund", async () => {
    const { service, repo } = make();
    const record = { _id: id(), grossPaise: 10_000, refundedPaise: 8_000, originalCommissionPaise: 1_000, commissionPaise: 200, ownerNetPaise: 1_800 };
    repo.findCommissionByBooking.mockResolvedValue(record);
    repo.updateCommission.mockImplementation(async (_id: unknown, _expected: unknown, set: object) => ({ ...record, ...set }));

    await service.adjustForRefund(id(), 50_000);
    expect(repo.updateCommission).toHaveBeenLastCalledWith(record._id, 8_000, expect.objectContaining({ refundedPaise: 10_000, status: "reversed" }), expect.anything());

    repo.updateCommission.mockClear();
    expect((await service.adjustForRefund(id(), -100))?.ownerNetDeltaPaise).toBe(0);
    expect(repo.updateCommission).not.toHaveBeenCalled();
  });

  it("returns null for a booking that carried no commission", async () => {
    const { service, repo } = make();
    repo.findCommissionByBooking.mockResolvedValue(null);
    expect(await service.adjustForRefund(id(), 1_000)).toBeNull();
  });
});

describe("SubscriptionService: renewal window and payment checks", () => {
  const NOW = new Date("2026-12-10T00:00:00.000Z");
  const ownerId = id().toString();

  function make(options: { gatewaySecret?: string; testPayments?: boolean; wallet?: object } = {}) {
    const repo = {
      expireLapsedFixed: vi.fn(),
      markRenewalDue: vi.fn(),
      findByStatus: vi.fn(),
      openPaymentFor: vi.fn().mockResolvedValue(null),
      findById: vi.fn(),
      createPayment: vi.fn(async (data: Record<string, unknown>) => ({ _id: id(), createdAt: NOW, ...data })),
      findPayment: vi.fn(),
      findPaymentByOrder: vi.fn(),
      settlePayment: vi.fn(),
      capturePayment: vi.fn(),
      claimGatewayPayment: vi.fn(),
      noteCapture: vi.fn(),
    };
    const gateway = new SignedPaymentGateway("gatewaySecret" in options ? options.gatewaySecret : "a-test-secret-that-is-long");
    const findOwner = vi.fn().mockResolvedValue({ role: "owner", ownerStatus: "approved", blocked: false });
    const service = new SubscriptionService(repo as never, gateway, vi.fn(), { find: findOwner } as never, options.testPayments ?? true, options.wallet as never);
    return { service, repo, gateway, findOwner };
  }
  const activeFixed = (expiresInDays: number) => ({
    _id: id(),
    ownerId: new mongoose.Types.ObjectId(ownerId),
    planType: "fixed",
    expiryDate: new Date(NOW.getTime() + expiresInDays * DAY_MS),
    pricing: { monthlyAmountPaise: 49_900 },
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("expires lapsed plans and flags those due within 7 days before deciding", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue(activeFixed(3));
    await service.renew(ownerId);
    expect(repo.expireLapsedFixed).toHaveBeenCalledWith(NOW);
    expect(repo.markRenewalDue).toHaveBeenCalledWith(NOW, new Date(NOW.getTime() + 7 * DAY_MS));
  });

  it("opens renewal in the last 7 days, at the owner's agreed price", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue(activeFixed(7));
    await service.renew(ownerId);
    expect(repo.createPayment).toHaveBeenCalledWith(expect.objectContaining({ kind: "renewal", amountPaise: 49_900, status: "created" }));
  });

  it("refuses to renew too early, or without an active fixed plan", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue(activeFixed(8));
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 409, message: M.RENEW_TOO_EARLY });

    repo.findByStatus.mockResolvedValue(null);
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 409, message: M.RENEW_NOT_ACTIVE });
    expect(repo.createPayment).not.toHaveBeenCalled();
  });

  it("marks what it opens as simulated only while payments are simulated", async () => {
    for (const simulated of [true, false]) {
      const { service, repo } = make({ testPayments: simulated });
      repo.findByStatus.mockResolvedValue(activeFixed(3));
      await service.renew(ownerId);
      expect((repo.createPayment.mock.calls[0]![0] as { mode?: string }).mode).toBe(simulated ? "simulated" : undefined);
    }
  });

  it("a genuine gateway result with simulation off is given no mode, so nothing calls it real or simulated", async () => {
    const { service, repo, gateway } = make({ testPayments: false, wallet: { markerSeq: vi.fn().mockResolvedValue(0) } });
    const payment = {
      _id: id(),
      ownerId: new mongoose.Types.ObjectId(ownerId),
      subscriptionId: id(),
      kind: "initial",
      amountPaise: 49_900,
      status: "created",
      provider: gateway.provider,
      providerOrderId: "order_1",
      createdAt: NOW,
    };
    repo.findPayment.mockResolvedValue(payment);
    repo.findById.mockResolvedValue(null);
    // The capture is saved; what follows finds the record already finished.
    repo.findPaymentByOrder.mockResolvedValue(payment);
    repo.claimGatewayPayment.mockResolvedValue(true);
    repo.capturePayment.mockImplementation(async () => {
      repo.findPayment.mockResolvedValue({ ...payment, status: "paid", providerPaymentId: "pay_1" });
      return payment;
    });
    const event = { event: "payment.captured", orderId: "order_1", paymentId: "pay_1", amount: 49_900, currency: "INR" };
    const raw = JSON.stringify(event);
    await service.handleWebhook(raw, createHmac("sha256", "a-test-secret-that-is-long").update(raw).digest("hex"), event);
    // The capture writes no mode, and nothing else is written over the record's.
    expect(repo.capturePayment.mock.calls[0]).toEqual([payment._id, "pay_1"]);
    expect(repo.settlePayment).not.toHaveBeenCalled();
  });

  it("refuses payments when no gateway secret is configured", async () => {
    const { service, repo } = make({ gatewaySecret: undefined });
    repo.findByStatus.mockResolvedValue(activeFixed(3));
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("refuses an owner who is not approved, or is blocked", async () => {
    const { service, findOwner } = make();
    findOwner.mockResolvedValue({ role: "owner", ownerStatus: "pending" });
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 403 });
    findOwner.mockResolvedValue({ role: "owner", ownerStatus: "approved", blocked: true });
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("settles nothing when a checkout signature is wrong", async () => {
    const { service, repo } = make();
    repo.findPayment.mockResolvedValue({ _id: id(), ownerId: new mongoose.Types.ObjectId(ownerId), providerOrderId: "order_1" });
    const error = await service.verifyPayment(ownerId, "p1", "pay_1", "forged").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(400);
    expect(repo.settlePayment).not.toHaveBeenCalled();
  });

  it("hides another owner's payment as not found", async () => {
    const { service, repo, gateway } = make();
    repo.findPayment.mockResolvedValue({ _id: id(), ownerId: id(), providerOrderId: "order_1" });
    await expect(service.verifyPayment(ownerId, "p1", "pay_1", gateway.sign("order_1", "pay_1"))).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses a webhook with a missing or wrong signature before reading the body", async () => {
    const { service, repo } = make();
    await expect(service.handleWebhook("{}", undefined, { orderId: "order_1" })).rejects.toMatchObject({ statusCode: 401 });
    await expect(service.handleWebhook("{}", "forged", { orderId: "order_1" })).rejects.toMatchObject({ statusCode: 401 });
    expect(repo.findPaymentByOrder).not.toHaveBeenCalled();
  });

  it("refuses test payments where they are switched off (production)", async () => {
    const { service, repo } = make({ testPayments: false });
    await expect(service.testPayment(ownerId, "p1", "success")).rejects.toMatchObject({ statusCode: 403 });
    expect(repo.findPayment).not.toHaveBeenCalled();
  });
});
