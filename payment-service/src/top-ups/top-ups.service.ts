/*
 * Adding money to a wallet through Razorpay. The wallet is credited only after Razorpay itself, not the browser, has said that
 * the money was taken, for this order and this amount. It can say so in three ways, in any order and any number of times: when
 * the browser reports a payment, by webhook, and when the sweep asks about an order that nobody reported (a closed tab, a
 * webhook that never came). The wallet adds the money once per top-up, so all of them may.
 */
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { Types } from "mongoose";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { WalletClient } from "../clients/wallet/wallet.client";
import { ERROR_CODES } from "../constants/error-codes";
import { TOP_UP_MESSAGES as M } from "../constants/messages";
import { NotificationsService } from "../notifications/notifications.service";
import type { CaptureReviewReason } from "../payments/domain/gateway-capture-review";
import { GATEWAY_CURRENCY } from "../payments/domain/subscription-payment";
import { PaymentRepository } from "../payments/infrastructure/persistence/payment.repository";
import { AppError } from "../utils/app-error";
import { topUpKey, type WalletTopUp } from "./domain/wallet-top-up";
import type { TopUpOptionsDto, TopUpOrderDto } from "./dto/top-up.dto";
import { gatewayPayment } from "./gateway/razorpay-top-up.gateway";
import { type GatewayPayment, GatewayUnavailableError, TopUpGateway } from "./gateway/top-up.gateway";
import { WalletTopUpRepository } from "./infrastructure/persistence/wallet-top-up.repository";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** After how long an unpaid order is asked about, each time counted from the one before. Then it is given up. */
const CHECK_AFTER = [2 * MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR, 72 * HOUR] as const;
/** After how long money that was taken but did not reach the wallet is sent there again. */
const CREDIT_AGAIN = MINUTE;
const BATCH = 50;

const inFuture = (ms: number) => new Date(Date.now() + ms);

@Injectable()
export class TopUpsService {
  private readonly logger = new Logger(TopUpsService.name);

  constructor(
    private readonly walletTopUpRepository: WalletTopUpRepository,
    /** For captures that a person has to look at. */
    private readonly paymentRepository: PaymentRepository,
    private readonly walletClient: WalletClient,
    private readonly notificationsService: NotificationsService,
    /** Null while no Razorpay keys are set: nobody can add money then. */
    @Inject(TopUpGateway) private readonly topUpGateway: TopUpGateway | null,
  ) {}

  options(): TopUpOptionsDto {
    return { enabled: !!this.topUpGateway, testMode: this.topUpGateway?.mode === "simulated" };
  }

  async start(user: JwtPayload, amountRupees: number): Promise<TopUpOrderDto> {
    this.assertHasWallet(user);
    const gateway = this.gateway();
    const _id = new Types.ObjectId();
    const amountPaise = amountRupees * 100;
    let orderId: string;
    try {
      orderId = await gateway.createOrder(amountPaise, GATEWAY_CURRENCY, _id.toString());
    } catch (e) {
      this.logger.error("A top-up could not be started", { reason: (e as Error).message });
      throw new AppError(M.UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
    // Saved before the browser hears of the order, so no order that can be paid is unknown here.
    await this.walletTopUpRepository.create({ _id, userId: user.userId, amountPaise, currency: GATEWAY_CURRENCY, orderId, mode: gateway.mode, checkAt: inFuture(CHECK_AFTER[0]) });
    return { id: _id.toString(), orderId, amountPaise, currency: GATEWAY_CURRENCY, keyId: gateway.keyId };
  }

  /**
   * The browser's report of a payment. Its signature shows that Razorpay made it, but not that the money was taken, so that
   * is asked. False: the payment is real, and the money follows when Razorpay says it has it.
   */
  async confirm(user: JwtPayload, id: string, paymentId: string, signature: string): Promise<boolean> {
    this.assertHasWallet(user);
    const gateway = this.gateway();
    const topUp = await this.walletTopUpRepository.find(id);
    if (!topUp || topUp.userId.toString() !== user.userId) throw new AppError(M.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (!gateway.verifyCheckout(topUp.orderId, paymentId, signature)) throw new AppError(M.INVALID_SIGNATURE, HttpStatus.BAD_REQUEST, ERROR_CODES.INVALID_SIGNATURE);
    try {
      const payment = await gateway.payment(paymentId);
      return !!payment && (await this.settle(topUp, payment)) !== "unpaid";
    } catch (e) {
      // The sweep goes on from here.
      this.logger.warn("A top-up is not in the wallet yet", { topUpId: id, reason: (e as Error).message });
      return false;
    }
  }

  /** Razorpay's own report. An error answer makes it report again. */
  async handleWebhook(rawBody: Buffer, signature: string | undefined, event: unknown): Promise<void> {
    if (!signature || !this.topUpGateway?.verifyWebhook(rawBody, signature)) throw new AppError(M.WEBHOOK_BAD, HttpStatus.UNAUTHORIZED, ERROR_CODES.INVALID_SIGNATURE);
    const { event: name, payload } = (event ?? {}) as { event?: unknown; payload?: { payment?: { entity?: unknown } } };
    if (name !== "payment.captured") return;
    const payment = gatewayPayment(payload?.payment?.entity);
    if (!payment) return this.logger.warn("Razorpay reported a payment that belongs to no order", { event: name });
    const topUp = await this.walletTopUpRepository.findByOrder(payment.orderId);
    if (!topUp) return await this.review(payment, "unknown_order");
    await this.settle(topUp, payment, true);
  }

  /** Finishes what nobody reported, or what stopped half way. */
  async recover(): Promise<{ finished: number; failed: number }> {
    let finished = 0;
    let failed = 0;
    let silent = false;
    for (const topUp of await this.walletTopUpRepository.due(this.topUpGateway?.mode, new Date(), BATCH)) {
      // Only what does not need Razorpay goes on while it is silent.
      if (silent && topUp.status !== "captured") continue;
      try {
        if (await this.finish(topUp)) finished++;
      } catch (e) {
        failed++;
        this.logger.warn("A top-up could not be finished", { topUpId: topUp._id.toString(), status: topUp.status, reason: (e as Error).message });
        await this.walletTopUpRepository.postpone(topUp._id, inFuture(CREDIT_AGAIN));
        silent ||= e instanceof GatewayUnavailableError;
      }
    }
    return { finished, failed };
  }

  private async finish(topUp: WalletTopUp): Promise<boolean> {
    if (topUp.status === "captured") {
      await this.credit(topUp, true);
      return true;
    }
    const payments = await this.gateway().paymentsOf(topUp.orderId);
    const paid = payments.find((p) => p.status === "captured") ?? payments.find((p) => p.status === "authorized");
    if (paid && (await this.settle(topUp, paid, true)) === "credited") return true;
    const next = CHECK_AFTER[topUp.checks + 1];
    await this.walletTopUpRepository.notPaid(topUp._id, next === undefined ? undefined : inFuture(next));
    return false;
  }

  /** `tell`: whoever paid is not looking at the page that would say so. */
  private async settle(topUp: WalletTopUp, reported: GatewayPayment, tell = false): Promise<"credited" | "unpaid" | "review"> {
    const wrong: CaptureReviewReason | null =
      reported.orderId !== topUp.orderId ? "unknown_order" : reported.amountPaise !== topUp.amountPaise ? "amount_mismatch" : reported.currency !== topUp.currency ? "currency_mismatch" : null;
    if (wrong) {
      await this.review(reported, wrong);
      return "review";
    }
    let payment: GatewayPayment | null = reported;
    if (payment.status === "authorized") {
      const gateway = this.gateway();
      // Refused when it was taken in the meantime, for Razorpay does that by itself too.
      payment = (await gateway.capture(payment)) ?? (await gateway.payment(payment.id));
    }
    if (payment?.status !== "captured") return "unpaid";
    const saved = await this.walletTopUpRepository.capture(topUp._id, payment.id, inFuture(CREDIT_AGAIN));
    if (!saved) {
      await this.review(payment, "payment_id_used");
      return "review";
    }
    if (saved.status !== "credited") await this.credit(saved, tell);
    return "credited";
  }

  private async credit(topUp: WalletTopUp, tell: boolean): Promise<void> {
    await this.walletClient.topUpOnce(topUp.userId.toString(), topUp.amountPaise, topUpKey(topUp._id.toString()));
    if ((await this.walletTopUpRepository.credited(topUp._id)) && tell) await this.notificationsService.notify(topUp.userId.toString(), M.ADDED_TITLE, M.added(topUp.amountPaise));
  }

  private async review(payment: GatewayPayment, reason: CaptureReviewReason): Promise<void> {
    this.logger.error("Razorpay took a payment that no top-up can use", { orderId: payment.orderId, paymentId: payment.id, reason });
    await this.paymentRepository.noteCapture({ orderId: payment.orderId, providerPaymentId: payment.id, reason, amountPaise: payment.amountPaise, currency: payment.currency.slice(0, 10) });
  }

  private gateway(): TopUpGateway {
    if (!this.topUpGateway) throw new AppError(M.NOT_CONFIGURED, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENTS_NOT_CONFIGURED);
    return this.topUpGateway;
  }

  /** Drivers and station owners have wallets. Admins do not. */
  private assertHasWallet(user: JwtPayload): void {
    if (user.role === "admin") throw new AppError(M.NO_WALLET, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }
}
