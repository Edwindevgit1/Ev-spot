/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { AdminDashboardController } from "../controllers/adminDashboard.controller";
import { HealthController } from "../controllers/health.controller";
import { InternalPaymentController } from "../controllers/internalPayment.controller";
import { PlanPaymentController } from "../controllers/planPayment.controller";
import { TopUpController } from "../controllers/topUp.controller";
import { AuthMiddleware } from "../middlewares/auth.middleware";
import { InternalServiceMiddleware } from "../middlewares/internalService.middleware";
import { RateLimitMiddleware } from "../middlewares/rateLimit.middleware";
import { PaymentFiguresRepository } from "../repositories/paymentFigures.repository";
import { PaymentRepository } from "../repositories/payment.repository";
import { TopUpRepository } from "../repositories/topUp.repository";
import { TokenService } from "../services/auth/token.service";
import { OwnerDirectory } from "../services/clients/ownerDirectory";
import { SubscriptionClient } from "../services/clients/subscription.client";
import { UserServiceClient } from "../services/clients/userService.client";
import { WalletClient } from "../services/clients/wallet.client";
import { AdminDashboardService } from "../services/dashboard/adminDashboard.service";
import { dashboardSources } from "../services/dashboard/dashboardSources";
import { paymentOperations } from "../services/internal/paymentOperations";
import { ImportGate } from "../services/migration/importGate";
import { NotificationRelay } from "../services/notification/notificationRelay";
import { NotificationService } from "../services/notification/notification.service";
import { NotificationServiceClient } from "../services/notification/notificationService.client";
import { CommissionService } from "../services/payment/commission.service";
import { SignedPaymentGateway } from "../services/payment/paymentGateway";
import { PlanPaymentService } from "../services/payment/planPayment.service";
import { WalletPlanReconciler } from "../services/payment/walletPlanReconciler";
import { RazorpayGateway } from "../services/topup/razorpayGateway";
import { TopUpService } from "../services/topup/topUp.service";
import { TopUpReconciler } from "../services/topup/topUpReconciler";
import { Logger } from "../utils/logger";
import { NoticePublisher } from "../utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "payment", Logger) : undefined;
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const wallet = new WalletClient(env.WALLET_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const plans = new SubscriptionClient(env.SUBSCRIPTION_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const importGate = new ImportGate(env.LEGACY_DATA === "none");
  const notifications = new NotificationService(new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher));

  const repository = new PaymentRepository();
  // Only while payments are simulated is there a built-in secret to sign test payments with. See env.ts.
  const gateway = new SignedPaymentGateway(env.paymentSecret);
  const commissionService = new CommissionService(repository, plans, env.paymentsSimulated);
  const notify = (id: string, title: string, body: string) => notifications.notify(id, title, body);
  const paymentService = new PlanPaymentService(repository, gateway, notify, new OwnerDirectory(users), plans, env.paymentsSimulated, wallet);
  const walletPlanPayments = paymentService.walletPayments!;
  const razorpay = env.razorpay && new RazorpayGateway(env.razorpay.keyId, env.razorpay.keySecret, env.razorpay.webhookSecret, env.RAZORPAY_API_URL);
  const topUpService = new TopUpService(new TopUpRepository(), repository, wallet, notify, razorpay);
  const figures = new PaymentFiguresRepository();
  const dashboard = new AdminDashboardService(figures, dashboardSources(users, env.STATION_SERVICE_URL, env.BOOKING_SERVICE_URL, env.INTERNAL_SERVICE_KEY));

  return {
    wallet,
    walletPlanPayments,
    importGate,
    notifications,
    plans,
    paymentService,
    topUpService,
    topUpController: new TopUpController(topUpService),
    paymentController: new PlanPaymentController(paymentService),
    internalPaymentController: new InternalPaymentController(paymentOperations(commissionService, repository, paymentService)),
    adminDashboardController: new AdminDashboardController(dashboard),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
    /** What a crash, or another service being down, can leave half done. */
    jobs: () => [
      // Never on records that are still being brought over: a payment whose plan is not here yet would look refused.
      new WalletPlanReconciler({ recover: async () => ((await importGate.isReady()) ? await walletPlanPayments.recover() : { finished: 0, failed: 0 }) }, Logger, env.SWEEP_INTERVAL_MS),
      new TopUpReconciler(topUpService, Logger, env.SWEEP_INTERVAL_MS),
      new NotificationRelay(notifications, Logger, env.NOTIFICATION_RELAY_INTERVAL_MS),
    ],
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotPaymentDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotPaymentDependencies ??= build(getEnv()));
