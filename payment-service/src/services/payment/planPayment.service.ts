/*
 * Taking money for plans, and the records of it: payments, revenue and commissions. The plans themselves are the subscription
 * service's: what is due, at what price and whether a payment buys it are asked there.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { SUBSCRIPTION_MESSAGES as M } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { GATEWAY_CURRENCY, WALLET_PROVIDER, type CaptureReviewReason } from "../../constants/payment.constants";
import type { ICommissionDTO, IPaymentDTO, IRevenueDTO, ISubscriptionDTO } from "../../dtos/payment.dto";
import { toCommissionDTO, toPaymentDTO } from "../../mappers/payment.mapper";
import type { ISubscriptionPayment } from "../../models/payment.model";
import type { PaymentRepository } from "../../repositories/payment.repository";
import type { IPaymentGateway } from "./paymentGateway";
import { periodOf, WalletPlanPayments } from "./walletPlanPayments";
import type { IOwnerDirectory } from "../../interfaces/service/clients/IOwnerDirectory";
import type { IPlanWallet } from "../../interfaces/service/clients/IPlanWallet";
import type { IPlanSnapshot, ISubscriptionPlans } from "../../interfaces/service/clients/ISubscriptionPlans";
import { Logger } from "../../utils/logger";

export type Notify = (userId: string, title: string, body: string) => Promise<void>;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;
const conflict = (message: string, code: string = ERROR_CODES.SUBSCRIPTION_CONFLICT) => new AppError(message, StatusCode.CONFLICT, code);

/** What a gateway result led to. `awaitingConfirmation`: kept until the gateway's own report confirms the amount. */
export interface SettleResult {
  payment: IPaymentDTO;
  subscription: ISubscriptionDTO | null;
  awaitingConfirmation?: true;
}
export interface GatewayEvent {
  event?: string;
  orderId?: string;
  paymentId?: string;
  reason?: string;
  /** In paise, and its currency: what was captured. */
  amount?: unknown;
  currency?: unknown;
}

export type PaymentOutcome = { outcome: "paid"; providerPaymentId: string } | { outcome: "failed"; providerPaymentId?: string; reason: string };

export class PlanPaymentService {
  constructor(
    private _repo: PaymentRepository,
    private _gateway: IPaymentGateway,
    private _notify: Notify,
    /** Who owners are: the user service knows. */
    private _owners: IOwnerDirectory,
    /** The plans being paid for. */
    private _plans: ISubscriptionPlans,
    /**
     * Payments are pretend money: an owner can complete or fail one from the app, with a real signature, without a hosted
     * gateway, and every payment and revenue line is stored as simulated.
     */
    private _simulated: boolean,
    /** Plans are paid from the owner's wallet; the money then goes to the platform's revenue. */
    wallet?: IPlanWallet,
  ) {
    this.walletPayments = wallet ? new WalletPlanPayments(_repo, wallet, _plans, _notify) : undefined;
  }

  /** Charging and recovery of plans paid from the wallet. */
  readonly walletPayments: WalletPlanPayments | undefined;

  /** Stored on whatever is paid for while payments are simulated. It comes from configuration, never from a request. */
  private stamp(): { mode?: "simulated" } {
    return this._simulated ? { mode: "simulated" } : {};
  }

  /** A wallet payment is settled where the money is taken, so no gateway result may touch one. */
  private assertGatewayPayment(payment: ISubscriptionPayment): void {
    if (payment.provider !== this._gateway.provider) throw new AppError(M.NOT_GATEWAY_PAYMENT, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
  }

  // ------------------------------------------------------------------ for the subscription service

  /** What an owner's plan page shows of paying: the open payment of the subscription, and whether paying works at all. */
  async view(subscriptionId: string | null): Promise<{ openPayment: IPaymentDTO | null; testPaymentsEnabled: boolean; paymentsConfigured: boolean }> {
    const open = subscriptionId ? await this._repo.openPaymentFor(subscriptionId) : null;
    return { openPayment: open ? toPaymentDTO(open) : null, testPaymentsEnabled: this._simulated, paymentsConfigured: this._gateway.configured };
  }

  async listFor(ownerId: string): Promise<IPaymentDTO[]> {
    return (await this._repo.listPayments({ ownerId })).map((p) => toPaymentDTO(p));
  }

  /** A selection is over (cancelled, replaced or out of date): what is open on it is given up, and money taken for it returned. */
  async abandon(subscriptionId: string, reason: string): Promise<void> {
    const open = await this._repo.openPayments(subscriptionId);
    // A wallet payment in flight may have taken money, so it is not simply marked failed.
    const inWallet = (p: ISubscriptionPayment) => !!this.walletPayments && p.provider === WALLET_PROVIDER && p.providerOrderId.startsWith("wallet:");
    for (const p of open.filter((x) => !inWallet(x) && !x.capturedAt)) await this._repo.failUncaptured(p._id, reason);
    // The selection being over: what was taken, by either route, is returned; what was not is given up. The sweep repeats a failure.
    for (const p of open.filter((x) => inWallet(x) || (x.capturedAt && this.walletPayments))) await this.walletPayments!.complete(p._id).catch(() => undefined);
  }

  // ------------------------------------------------------------------ owner

  async commissions(ownerId: string): Promise<{ commissions: ICommissionDTO[]; totals: { grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number } }> {
    const [rows, totals] = await Promise.all([this._repo.listCommissions({ ownerId }), this._repo.commissionTotals(ownerId)]);
    return { commissions: rows.map((c) => toCommissionDTO(c)), totals };
  }

  /** Pays the pending fixed selection from the owner's wallet. The plan activates at once. */
  async payFromWallet(ownerId: string, subscriptionId: string): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    await this._plans.prepareToPay(ownerId);
    const resumed = await this.wallet().resume(ownerId, (p) => p.subscriptionId.toString() === subscriptionId);
    if (resumed) return await this.paidResult(resumed);
    // A request that arrives as another completes the same selection is answered with that payment, not a second charge.
    const sub = await this._plans.pendingForPayment(ownerId, subscriptionId);
    return await this.paidResult(await this.wallet().pay(sub, "initial", this.stamp()));
  }

  /** Pays the next month of the active fixed plan from the owner's wallet, at the price they agreed to. */
  async renewFromWallet(ownerId: string): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    await this._plans.prepareToPay(ownerId);
    // First: a renewal that stopped half way may already have moved the expiry that the renewal rules read.
    const resumed = await this.wallet().resume(ownerId, (p) => p.kind === "renewal");
    if (resumed) return await this.paidResult(resumed);
    return await this.paidResult(await this.wallet().pay(await this._plans.renewable(ownerId), "renewal", this.stamp()));
  }

  private wallet(): WalletPlanPayments {
    if (!this.walletPayments) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
    return this.walletPayments;
  }

  private async paidResult(payment: ISubscriptionPayment): Promise<{ payment: IPaymentDTO; subscription: ISubscriptionDTO | null }> {
    // The money is settled by now. A plan that cannot be read just now must not make that look like a failure.
    const subscription = await this._plans.describe(payment.subscriptionId.toString()).catch((e) => {
      Logger.warn("Paid, but the subscription service did not describe the plan", { reason: (e as Error).message });
      return null;
    });
    return { payment: toPaymentDTO(payment), subscription };
  }

  /** Starts (or returns the open) payment for a pending fixed selection. */
  async startPayment(ownerId: string, subscriptionId: string): Promise<IPaymentDTO> {
    await this._plans.prepareToPay(ownerId);
    this.assertPaymentsReady();
    return toPaymentDTO(await this.openOrCreatePayment(await this._plans.pendingForPayment(ownerId, subscriptionId), "initial"));
  }

  /** The owner pays for the next month of an active fixed plan, at the price they agreed to. */
  async renew(ownerId: string): Promise<IPaymentDTO> {
    await this._plans.prepareToPay(ownerId);
    this.assertPaymentsReady();
    return toPaymentDTO(await this.openOrCreatePayment(await this._plans.renewable(ownerId), "renewal"));
  }

  private assertPaymentsReady(): void {
    if (!this._gateway.configured) throw new AppError(M.PAYMENTS_NOT_CONFIGURED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
  }

  private async openOrCreatePayment(sub: IPlanSnapshot, kind: "initial" | "renewal"): Promise<ISubscriptionPayment> {
    const period = periodOf(kind, sub);
    const open = await this._repo.openPaymentFor(sub._id, period);
    // A wallet payment left unsettled is not one the gateway can finish.
    if (open && open.provider === this._gateway.provider) return open;
    // The amount is the owner's agreed snapshot, never something the client sends.
    const amountPaise = sub.pricing.monthlyAmountPaise!;
    const { orderId } = await this._gateway.createOrder(amountPaise, sub._id.toString());
    return await this._repo.createPayment({
      ownerId: sub.ownerId,
      subscriptionId: sub._id,
      kind,
      amountPaise,
      status: "created",
      provider: this._gateway.provider,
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
  async verifyPayment(ownerId: string, paymentId: string, providerPaymentId: string, signature: string): Promise<SettleResult> {
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (!this._gateway.verifyPayment(payment.providerOrderId, providerPaymentId, signature)) throw new AppError(M.INVALID_SIGNATURE, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_SIGNATURE);
    const captured =
      (payment.providerPaymentId === providerPaymentId && (!!payment.capturedAt || payment.status === "paid")) || !!payment.extraCaptures?.some((e) => e.providerPaymentId === providerPaymentId);
    if (captured) return await this.settle(payment, { outcome: "paid", providerPaymentId });
    if (await this._repo.findPaymentByProviderId(providerPaymentId)) throw conflict(M.PAYMENT_ALREADY_USED);
    await this._repo.noteCapture({ orderId: payment.providerOrderId, providerPaymentId, reason: "awaiting_amount", paymentId: payment._id, ownerId: payment.ownerId });
    return { payment: toPaymentDTO(payment), subscription: null, awaitingConfirmation: true };
  }

  /**
   * Test mode: completes or fails the payment as a gateway would, for the amount of the order. Only for orders that were opened
   * as simulated, whatever the configuration says now.
   */
  async testPayment(ownerId: string, paymentId: string, outcome: "success" | "failure"): Promise<SettleResult> {
    if (!this._simulated) throw new AppError(M.TEST_PAYMENTS_OFF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    const payment = await this.ownedPayment(ownerId, paymentId);
    this.assertGatewayPayment(payment);
    if (payment.mode !== "simulated") throw new AppError(M.TEST_PAYMENTS_OFF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (outcome === "failure") return await this.settle(payment, { outcome: "failed", reason: "Test payment failed" });
    return await this.settle(payment, { outcome: "paid", providerPaymentId: `pay_test_${payment._id.toString()}` });
  }

  private async ownedPayment(ownerId: string, paymentId: string): Promise<ISubscriptionPayment> {
    const payment = await this._repo.findPayment(paymentId);
    if (!payment || payment.ownerId.toString() !== ownerId) throw new AppError(M.PAYMENT_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return payment;
  }

  /**
   * The gateway's server-to-server call. The body is only trusted after its signature checks out. A reported capture is never
   * answered with success until it is applied, returned, or saved for review.
   */
  async handleWebhook(rawBody: Buffer | string, signature: string | undefined, event: GatewayEvent): Promise<void> {
    if (!signature || !this._gateway.verifyWebhook(rawBody, signature)) throw new AppError(M.WEBHOOK_BAD, StatusCode.UNAUTHORIZED, ERROR_CODES.INVALID_SIGNATURE);
    if (event.event === "payment.captured") return await this.captureReported(event);
    if (event.event !== "payment.failed" || !event.orderId) return;
    const payment = await this._repo.findPaymentByOrder(String(event.orderId));
    if (!payment) return;
    this.assertGatewayPayment(payment);
    await this.settle(payment, { outcome: "failed", reason: event.reason ?? "Payment failed" });
  }

  private async captureReported(event: GatewayEvent): Promise<void> {
    const orderId = typeof event.orderId === "string" ? event.orderId : "";
    const providerPaymentId = typeof event.paymentId === "string" ? event.paymentId : "";
    const amountPaise = typeof event.amount === "number" ? event.amount : undefined;
    const currency = typeof event.currency === "string" ? event.currency.slice(0, 10) : undefined;
    const payment = orderId ? await this._repo.findPaymentByOrder(orderId) : null;
    const keep = async (reason: CaptureReviewReason): Promise<void> => {
      await this._repo.noteCapture({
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
    if (payment.provider !== this._gateway.provider) {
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
   * (see WalletPlanPayments). The checkout call and the webhook can both arrive, in any order, any number of times.
   */
  private async settle(payment: ISubscriptionPayment, result: PaymentOutcome): Promise<SettleResult> {
    if (result.outcome === "failed") {
      // Never over a capture: a failure reported for an order whose money was taken changes nothing.
      const failed = await this._repo.failUncaptured(payment._id, result.reason);
      return { payment: toPaymentDTO(failed ?? (await this._repo.findPayment(payment._id.toString())) ?? payment), subscription: null };
    }

    const used = () => conflict(M.PAYMENT_ALREADY_USED, ERROR_CODES.PAYMENT_ID_USED);
    let outcome: { payment: ISubscriptionPayment; applied: boolean } | null;
    try {
      outcome = await this.wallet().capture(payment, result.providerPaymentId);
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

  // ------------------------------------------------------------------ admin

  /** The platform's revenue wallet: real money collected, with pretend and unclassified money kept apart from it. */
  async revenue(): Promise<IRevenueDTO> {
    const [entries, totals, missing] = await Promise.all([this._repo.listRevenueEntries(100), this._repo.revenueTotals(), this._repo.paidWithoutRevenue()]);
    const names = await this._owners.names([...entries, ...missing.payments].map((e) => e.ownerId));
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

  async adminPayments(): Promise<IPaymentDTO[]> {
    const rows = await this._repo.listPayments({});
    const names = await this._owners.names(rows.map((r) => r.ownerId));
    return rows.map((r) => toPaymentDTO(r, names.get(r.ownerId.toString())));
  }

  async adminCommissions(): Promise<ICommissionDTO[]> {
    const rows = await this._repo.listCommissions({});
    const names = await this._owners.names(rows.map((r) => r.ownerId));
    return rows.map((r) => toCommissionDTO(r, names.get(r.ownerId.toString())));
  }
}
