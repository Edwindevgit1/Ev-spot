import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { type PlanSnapshot, SubscriptionClient } from "../clients/subscription/subscription.client";
import { UserClient } from "../clients/user/user.client";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { CaptureReviewReason } from "./domain/gateway-capture-review";
import { periodOf } from "./domain/payment-keys";
import { GATEWAY_CURRENCY, type PaymentKind, type SubscriptionPayment, WALLET_PROVIDER } from "./domain/subscription-payment";
import type { CommissionDto, OwnerCommissionsDto } from "./dto/commission.dto";
import type { PaidPlanDto, PaymentDto, PaymentViewDto, SettledPaymentDto } from "./dto/payment.dto";
import type { RevenueDto } from "./dto/revenue.dto";
import { PaymentGateway } from "./gateway/payment.gateway";
import { PaymentRepository } from "./infrastructure/persistence/payment.repository";
import { toCommissionDto, toPaymentDto } from "./payment.mapper";
import { WalletPlanPaymentsService } from "./wallet-plan-payments.service";

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, HttpStatus.CONFLICT, code);

/** What the gateway reports. Only trusted once its signature checks out. */
export interface GatewayEvent {
  event?: string;
  orderId?: string;
  paymentId?: string;
  reason?: string;
  /** In paise, and its currency: what was captured. */
  amount?: unknown;
  currency?: unknown;
}

type PaymentOutcome = { outcome: "paid"; providerPaymentId: string } | { outcome: "failed"; providerPaymentId?: string; reason: string };

/**
 * Taking money for plans, and the records of it: payments, revenue and commissions. The plans themselves are the subscription
 * service's: what is due, at what price and whether a payment buys it are asked there. Plans are paid from the owner's
 * wallet; the money then goes to the platform's revenue.
 */
@Injectable()
export class PlanPaymentsService {
  private readonly logger = new Logger(PlanPaymentsService.name);
  /**
   * Payments are pretend money: an owner can complete or fail one from the app, with a real signature, without a hosted
   * gateway, and every payment and revenue line is stored as simulated.
   */
  private readonly simulated: boolean;

  constructor(
    private readonly paymentRepository: PaymentRepository,
    private readonly paymentGateway: PaymentGateway,
    /** Charging and recovery of plans, from the wallet or through the gateway. */
    private readonly walletPlanPaymentsService: WalletPlanPaymentsService,
    /** Who owners are. */
    private readonly userClient: UserClient,
    /** The plans being paid for. */
    private readonly subscriptionClient: SubscriptionClient,
    configService: ConfigService<AllConfigType>,
  ) {
    this.simulated = configService.getOrThrow("payments.simulated", { infer: true });
  }

  /** Stored on whatever is paid for while payments are simulated. It comes from configuration, never from a request. */
  private stamp(): { mode?: "simulated" } {
    return this.simulated ? { mode: "simulated" } : {};
  }

  /** A wallet payment is settled where the money is taken, so no gateway result may touch one. */
  private assertGatewayPayment(payment: SubscriptionPayment): void {
    if (payment.provider !== this.paymentGateway.provider) throw new AppError(M.NOT_GATEWAY_PAYMENT, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
  }

  /** What an owner's plan page shows of paying: the open payment of the subscription, and whether paying works at all. */
  async view(subscriptionId: string | null): Promise<PaymentViewDto> {
    const open = subscriptionId ? await this.paymentRepository.openPaymentFor(subscriptionId) : null;
    return { openPayment: open ? toPaymentDto(open) : null, testPaymentsEnabled: this.simulated, paymentsConfigured: this.paymentGateway.configured };
  }

  async listFor(ownerId: string): Promise<PaymentDto[]> {
    return (await this.paymentRepository.listPayments({ ownerId })).map((p) => toPaymentDto(p));
  }

  /** A selection is over (cancelled, replaced or out of date): what is open on it is given up, and money taken for it returned. */
  async abandon(subscriptionId: string, reason: string): Promise<void> {
    const open = await this.paymentRepository.openPayments(subscriptionId);
    // A wallet payment in flight may have taken money, so it is not simply marked failed.
    const inWallet = (p: SubscriptionPayment) => p.provider === WALLET_PROVIDER && p.providerOrderId.startsWith("wallet:");
    for (const p of open.filter((x) => !inWallet(x) && !x.capturedAt)) await this.paymentRepository.failUncaptured(p._id, reason);
    // The selection being over: what was taken, by either route, is returned; what was not is given up. The sweep repeats a failure.
    for (const p of open.filter((x) => inWallet(x) || x.capturedAt)) await this.walletPlanPaymentsService.complete(p._id).catch(() => undefined);
  }

  async commissions(ownerId: string): Promise<OwnerCommissionsDto> {
    const [rows, totals] = await Promise.all([this.paymentRepository.listCommissions({ ownerId }), this.paymentRepository.commissionTotals(ownerId)]);
    return { commissions: rows.map((c) => toCommissionDto(c)), totals };
  }

  /** Pays the pending fixed selection from the owner's wallet. The plan activates at once. */
  async payFromWallet(ownerId: string, subscriptionId: string): Promise<PaidPlanDto> {
    await this.subscriptionClient.prepareToPay(ownerId);
    const resumed = await this.walletPlanPaymentsService.resume(ownerId, (p) => p.subscriptionId.toString() === subscriptionId);
    if (resumed) return await this.paidResult(resumed);
    // A request that arrives as another completes the same selection is answered with that payment, not a second charge.
    const sub = await this.subscriptionClient.pendingForPayment(ownerId, subscriptionId);
    return await this.paidResult(await this.walletPlanPaymentsService.pay(sub, "initial", this.stamp()));
  }

  /** Pays the next month of the active fixed plan from the owner's wallet, at the price they agreed to. */
  async renewFromWallet(ownerId: string): Promise<PaidPlanDto> {
    await this.subscriptionClient.prepareToPay(ownerId);
    // First: a renewal that stopped half way may already have moved the expiry that the renewal rules read.
    const resumed = await this.walletPlanPaymentsService.resume(ownerId, (p) => p.kind === "renewal");
    if (resumed) return await this.paidResult(resumed);
    return await this.paidResult(await this.walletPlanPaymentsService.pay(await this.subscriptionClient.renewable(ownerId), "renewal", this.stamp()));
  }

  private async paidResult(payment: SubscriptionPayment): Promise<PaidPlanDto> {
    // The money is settled by now. A plan that cannot be read just now must not make that look like a failure.
    const subscription = await this.subscriptionClient.describe(payment.subscriptionId.toString()).catch((e) => {
      this.logger.warn("Paid, but the subscription service did not describe the plan", { reason: (e as Error).message });
      return null;
    });
    return { payment: toPaymentDto(payment), subscription };
  }

  /** Starts (or returns the open) payment for a pending fixed selection. */
  async startPayment(ownerId: string, subscriptionId: string): Promise<PaymentDto> {
    await this.subscriptionClient.prepareToPay(ownerId);
    this.assertPaymentsReady();
    return toPaymentDto(await this.openOrCreatePayment(await this.subscriptionClient.pendingForPayment(ownerId, subscriptionId), "initial"));
  }

  /** The owner pays for the next month of an active fixed plan, at the price they agreed to. */
  async renew(ownerId: string): Promise<PaymentDto> {
    await this.subscriptionClient.prepareToPay(ownerId);
    this.assertPaymentsReady();
    return toPaymentDto(await this.openOrCreatePayment(await this.subscriptionClient.renewable(ownerId), "renewal"));
  }

  private assertPaymentsReady(): void {
    if (!this.paymentGateway.configured) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
  }

  private async openOrCreatePayment(sub: PlanSnapshot, kind: PaymentKind): Promise<SubscriptionPayment> {
    const period = periodOf(kind, sub);
    const open = await this.paymentRepository.openPaymentFor(sub._id, period);
    // A wallet payment left unsettled is not one the gateway can finish.
    if (open && open.provider === this.paymentGateway.provider) return open;
    // The amount is the owner's agreed snapshot, never something the client sends.
    const amountPaise = sub.pricing.monthlyAmountPaise!;
    const { orderId } = await this.paymentGateway.createOrder(amountPaise, sub._id.toString());
    return await this.paymentRepository.createPayment({
      ownerId: sub.ownerId,
      subscriptionId: sub._id,
      kind,
      amountPaise,
      status: "created",
      provider: this.paymentGateway.provider,
      providerOrderId: orderId,
      period,
      currency: GATEWAY_CURRENCY,
      ...this.stamp(),
    });
  }

  /**
   * The checkout result, checked against its signature. The signature covers the order and the payment but no amount, so
   * nothing is applied from it: the capture is kept until the gateway's own report, which carries the amount. If that report
   * came first, this answers with what became of the payment.
   */
  async verifyPayment(ownerId: string, paymentId: string, providerPaymentId: string, signature: string): Promise<SettledPaymentDto> {
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (!this.paymentGateway.verifyPayment(payment.providerOrderId, providerPaymentId, signature)) throw new AppError(M.INVALID_SIGNATURE, HttpStatus.BAD_REQUEST, ERROR_CODES.INVALID_SIGNATURE);
    const captured =
      (payment.providerPaymentId === providerPaymentId && (!!payment.capturedAt || payment.status === "paid")) || !!payment.extraCaptures?.some((e) => e.providerPaymentId === providerPaymentId);
    if (captured) return await this.settle(payment, { outcome: "paid", providerPaymentId });
    if (await this.paymentRepository.findPaymentByProviderId(providerPaymentId)) throw conflict(M.PAYMENT_ALREADY_USED);
    await this.paymentRepository.noteCapture({ orderId: payment.providerOrderId, providerPaymentId, reason: "awaiting_amount", paymentId: payment._id, ownerId: payment.ownerId });
    return { payment: toPaymentDto(payment), subscription: null, awaitingConfirmation: true };
  }

  /**
   * Test mode: completes or fails the payment as a gateway would, for the amount of the order. Only for orders that were opened
   * as simulated, whatever the configuration says now.
   */
  async testPayment(ownerId: string, paymentId: string, outcome: "success" | "failure"): Promise<SettledPaymentDto> {
    if (!this.simulated) throw new AppError(M.TEST_PAYMENTS_OFF, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (payment.mode !== "simulated") throw new AppError(M.TEST_PAYMENTS_OFF, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (outcome === "failure") return await this.settle(payment, { outcome: "failed", reason: "Test payment failed" });
    return await this.settle(payment, { outcome: "paid", providerPaymentId: `pay_test_${payment._id.toString()}` });
  }

  private async ownedPayment(ownerId: string, paymentId: string): Promise<SubscriptionPayment> {
    const payment = await this.paymentRepository.findPayment(paymentId);
    if (!payment || payment.ownerId.toString() !== ownerId) throw new AppError(M.PAYMENT_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return payment;
  }

  /**
   * The gateway's server-to-server call. The body is only trusted after its signature checks out. A reported capture is never
   * answered with success until it is applied, returned, or saved for review.
   */
  async handleWebhook(rawBody: Buffer | string, signature: string | undefined, event: GatewayEvent): Promise<void> {
    if (!signature || !this.paymentGateway.verifyWebhook(rawBody, signature)) throw new AppError(M.WEBHOOK_BAD, HttpStatus.UNAUTHORIZED, ERROR_CODES.INVALID_SIGNATURE);
    if (event.event === "payment.captured") return await this.captureReported(event);
    if (event.event !== "payment.failed" || !event.orderId) return;
    const payment = await this.paymentRepository.findPaymentByOrder(String(event.orderId));
    if (!payment) return;
    this.assertGatewayPayment(payment);
    await this.settle(payment, { outcome: "failed", reason: event.reason ?? "Payment failed" });
  }

  private async captureReported(event: GatewayEvent): Promise<void> {
    const orderId = typeof event.orderId === "string" ? event.orderId : "";
    const providerPaymentId = typeof event.paymentId === "string" ? event.paymentId : "";
    const amountPaise = typeof event.amount === "number" ? event.amount : undefined;
    const currency = typeof event.currency === "string" ? event.currency.slice(0, 10) : undefined;
    const payment = orderId ? await this.paymentRepository.findPaymentByOrder(orderId) : null;
    const keep = async (reason: CaptureReviewReason): Promise<void> => {
      await this.paymentRepository.noteCapture({
        orderId,
        providerPaymentId,
        reason,
        ...(payment ? { paymentId: payment._id, ownerId: payment.ownerId } : {}),
        ...(amountPaise === undefined ? {} : { amountPaise }),
        ...(currency === undefined ? {} : { currency }),
      });
    };
    if (!orderId || !providerPaymentId) return await keep("incomplete");
    if (!payment) return await keep("unknown_order");
    if (payment.provider !== this.paymentGateway.provider) {
      await keep("not_a_gateway_order");
      return this.assertGatewayPayment(payment);
    }
    if (amountPaise === undefined || currency === undefined) return await keep("amount_missing");
    if (amountPaise !== payment.amountPaise) return await keep("amount_mismatch");
    if (currency !== (payment.currency ?? GATEWAY_CURRENCY)) return await keep("currency_mismatch");
    try {
      await this.settle(payment, { outcome: "paid", providerPaymentId });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.code === ERROR_CODES.PAYMENT_ID_USED) return await keep("payment_id_used");
      // Returned, or recorded as owed: dealt with.
      if (e.code !== ERROR_CODES.PAYMENT_NOT_APPLIED) throw e;
    }
  }

  /**
   * Applies a payment result. A capture is saved and then either buys the month its order was opened for or is returned, once
   * (see WalletPlanPaymentsService). The checkout call and the webhook can both arrive, in any order, any number of times.
   */
  private async settle(payment: SubscriptionPayment, result: PaymentOutcome): Promise<SettledPaymentDto> {
    if (result.outcome === "failed") {
      // Never over a capture: a failure reported for an order whose money was taken changes nothing.
      const failed = await this.paymentRepository.failUncaptured(payment._id, result.reason);
      return { payment: toPaymentDto(failed ?? (await this.paymentRepository.findPayment(payment._id.toString())) ?? payment), subscription: null };
    }

    const used = () => conflict(M.PAYMENT_ALREADY_USED, ERROR_CODES.PAYMENT_ID_USED);
    let outcome: { payment: SubscriptionPayment; applied: boolean } | null;
    try {
      outcome = await this.walletPlanPaymentsService.capture(payment, result.providerPaymentId);
    } catch (e) {
      // One gateway payment id belongs to one order.
      if (isDuplicateKey(e)) throw used();
      throw e;
    }
    if (!outcome) throw used();
    if (outcome.applied) return await this.paidResult(outcome.payment);
    // The capture is on record. It bought nothing: say what became of the money.
    const simulated = outcome.payment.mode === "simulated";
    throw conflict(simulated ? M.PAYMENT_RETURNED : M.PAYMENT_REFUND_DUE, ERROR_CODES.PAYMENT_NOT_APPLIED);
  }

  /** The platform's revenue wallet: real money collected, with pretend and unclassified money kept apart from it. */
  async revenue(): Promise<RevenueDto> {
    const [entries, totals, missing] = await Promise.all([this.paymentRepository.listRevenueEntries(100), this.paymentRepository.revenueTotals(), this.paymentRepository.paidWithoutRevenue()]);
    const names = await this.userClient.names([...entries, ...missing.payments].map((e) => e.ownerId));
    return {
      balancePaise: totals.live.totalPaise,
      count: totals.live.count,
      simulated: totals.simulated,
      unclassified: totals.unclassified,
      entries: entries.map((e) => {
        const who = names.get(e.ownerId.toString());
        return {
          id: e._id.toString(),
          paymentId: e.paymentId.toString(),
          ownerId: e.ownerId.toString(),
          ownerName: who?.name ?? null,
          ownerEmail: who?.email ?? null,
          planType: e.planType,
          kind: e.kind,
          amountPaise: e.amountPaise,
          mode: e.mode ?? null,
          createdAt: e.createdAt.toISOString(),
        };
      }),
      missing: {
        totalPaise: missing.totalPaise,
        count: missing.count,
        payments: missing.payments.map((p) => ({
          paymentId: p._id.toString(),
          ownerId: p.ownerId.toString(),
          ownerName: names.get(p.ownerId.toString())?.name ?? null,
          kind: p.kind,
          amountPaise: p.amountPaise,
          mode: p.mode ?? null,
          paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        })),
      },
    };
  }

  async adminPayments(): Promise<PaymentDto[]> {
    const rows = await this.paymentRepository.listPayments({});
    const names = await this.userClient.names(rows.map((r) => r.ownerId));
    return rows.map((r) => toPaymentDto(r, names.get(r.ownerId.toString())));
  }

  async adminCommissions(): Promise<CommissionDto[]> {
    const rows = await this.paymentRepository.listCommissions({});
    const names = await this.userClient.names(rows.map((r) => r.ownerId));
    return rows.map((r) => toCommissionDto(r, names.get(r.ownerId.toString())));
  }
}
