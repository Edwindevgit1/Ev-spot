/*
 * Unit tests for subscription maths, payment signatures and commission. No database: repositories are mocks.
 * The basic commission and month examples are in test/subscription.e2e-spec.ts; these add the edge cases.
 */
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigService } from "@nestjs/config";
import { AppError } from "../utils/app-error";
import { CommissionService } from "./commission.service";
import { commissionFor } from "./domain/commission-transaction";
import { SignedPaymentGateway } from "./gateway/signed-payment.gateway";
import { PlanPaymentsService } from "./plan-payments.service";
import { WalletPlanPaymentsService } from "./wallet-plan-payments.service";

const id = () => new mongoose.Types.ObjectId();
const paymentsConfig = (simulated: boolean) => new ConfigService({ payments: { simulated } });
const DAY_MS = 24 * 60 * 60 * 1000;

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
      createCommission: vi.fn(async (data: Record<string, unknown>): Promise<object | null> => ({ _id: id(), ...data })),
      findCommissionByBooking: vi.fn(),
      updateCommission: vi.fn(),
    };
    const plans = { commissionTerms: vi.fn() };
    return { repo, plans, service: new CommissionService(repo as never, plans as never, paymentsConfig(false)) };
  }
  const booking = () => ({ _id: id(), ownerId: id(), stationId: id(), userId: id() });

  it("takes nothing from an owner the subscription service names no percentage for", async () => {
    const { service, repo, plans } = make();
    plans.commissionTerms.mockResolvedValue(null);
    expect(await service.split(booking(), 25_200)).toEqual({ netPaise: 25_200, record: null, alreadyProcessed: false });
    expect(repo.createCommission).not.toHaveBeenCalled();
  });

  it("records the commission at the owner's accepted percentage and returns the net", async () => {
    const { service, repo, plans } = make();
    const subscriptionId = id();
    plans.commissionTerms.mockResolvedValue({ subscriptionId, percent: 10 });

    const split = await service.split(booking(), 25_200);

    expect(split.netPaise).toBe(22_680);
    expect(repo.createCommission).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionId, grossPaise: 25_200, commissionPercent: 10, commissionPaise: 2_520, ownerNetPaise: 22_680, status: "accrued" }),
    );
  });

  it("decides nothing while the subscription service cannot be asked", async () => {
    const { service, repo, plans } = make();
    plans.commissionTerms.mockRejectedValue(new Error("no answer"));
    await expect(service.split(booking(), 25_200)).rejects.toThrow("no answer");
    expect(repo.createCommission).not.toHaveBeenCalled();
  });

  it("reports a booking that was already processed, so the owner is not credited twice", async () => {
    const { service, repo, plans } = make();
    plans.commissionTerms.mockResolvedValue({ subscriptionId: id(), percent: 10 });
    repo.createCommission.mockResolvedValue(null); // the unique index refused a second record

    expect(await service.split(booking(), 25_200)).toEqual({ netPaise: 0, record: null, alreadyProcessed: true });
  });

  it("asks nothing for a zero amount or a booking with no owner", async () => {
    const { service, plans } = make();
    expect((await service.split(booking(), 0)).netPaise).toBe(0);
    expect((await service.split({ ...booking(), ownerId: undefined }, 500)).netPaise).toBe(500);
    expect(plans.commissionTerms).not.toHaveBeenCalled();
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

describe("PlanPaymentsService: renewal and payment checks", () => {
  const NOW = new Date("2026-12-10T00:00:00.000Z");
  const ownerId = id().toString();

  function make(options: { gatewaySecret?: string; testPayments?: boolean; wallet?: object } = {}) {
    const repo = {
      openPaymentFor: vi.fn().mockResolvedValue(null),
      createPayment: vi.fn(async (data: Record<string, unknown>) => ({ _id: id(), createdAt: NOW, ...data })),
      findPayment: vi.fn(),
      findPaymentByOrder: vi.fn(),
      settlePayment: vi.fn(),
      paidSince: vi.fn().mockResolvedValue(false),
      capturePayment: vi.fn(),
      claimGatewayPayment: vi.fn(),
      noteCapture: vi.fn(),
    };
    const gateway = new SignedPaymentGateway("gatewaySecret" in options ? options.gatewaySecret : "a-test-secret-that-is-long");
    const plans = { prepareToPay: vi.fn(), renewable: vi.fn(), stillDue: vi.fn(), applyPayment: vi.fn(), describe: vi.fn().mockResolvedValue(null) };
    const service = new PlanPaymentsService(
      repo as never,
      gateway,
      new WalletPlanPaymentsService(repo as never, options.wallet as never, plans as never, { notify: vi.fn() } as never),
      { names: vi.fn() } as never,
      plans as never,
      paymentsConfig(options.testPayments ?? true),
    );
    return { service, repo, gateway, plans };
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

  it("opens a renewal for the month the subscription service says is next, at the owner's agreed price", async () => {
    const { service, repo, plans } = make();
    const active = activeFixed(7);
    plans.renewable.mockResolvedValue(active);
    await service.renew(ownerId);
    expect(repo.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "renewal", amountPaise: 49_900, status: "created", subscriptionId: active._id, period: `renew-${active.expiryDate.getTime()}` }),
    );
  });

  it("opens nothing when the plan may not be renewed, or the owner may not have one", async () => {
    const { service, repo, plans } = make();
    plans.renewable.mockRejectedValue(new AppError("Too early.", 409));
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 409 });
    plans.prepareToPay.mockRejectedValue(new AppError("Not eligible.", 403));
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 403 });
    expect(repo.createPayment).not.toHaveBeenCalled();
  });

  it("marks what it opens as simulated only while payments are simulated", async () => {
    for (const simulated of [true, false]) {
      const { service, repo, plans } = make({ testPayments: simulated });
      plans.renewable.mockResolvedValue(activeFixed(3));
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
    const { service, plans } = make({ gatewaySecret: undefined });
    plans.renewable.mockResolvedValue(activeFixed(3));
    await expect(service.renew(ownerId)).rejects.toMatchObject({ statusCode: 503 });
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
