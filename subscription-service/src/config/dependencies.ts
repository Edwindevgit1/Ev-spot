/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { HealthController } from "../controllers/health.controller";
import { InternalSubscriptionController } from "../controllers/internalSubscription.controller";
import { SubscriptionController } from "../controllers/subscription.controller";
import { AuthMiddleware } from "../middlewares/auth.middleware";
import { InternalServiceMiddleware } from "../middlewares/internalService.middleware";
import { RateLimitMiddleware } from "../middlewares/rateLimit.middleware";
import { SubscriptionRepository } from "../repositories/subscription.repository";
import { TokenService } from "../services/auth/token.service";
import { OwnerDirectory } from "../services/clients/ownerDirectory";
import { PaymentClient } from "../services/clients/payment.client";
import { UserServiceClient } from "../services/clients/userService.client";
import { subscriptionOperations } from "../services/internal/subscriptionOperations";
import { ImportGate } from "../services/migration/importGate";
import { NotificationRelay } from "../services/notification/notificationRelay";
import { NotificationService } from "../services/notification/notification.service";
import { NotificationServiceClient } from "../services/notification/notificationService.client";
import { PlanPaymentsService } from "../services/subscription/planPayments.service";
import { SubscriptionService } from "../services/subscription/subscription.service";
import { Logger } from "../utils/logger";
import { NoticePublisher } from "../utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "subscription", Logger) : undefined;
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const payments = new PaymentClient(env.PAYMENT_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const importGate = new ImportGate(env.LEGACY_DATA === "none", payments);
  const notifications = new NotificationService(new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher));

  const repository = new SubscriptionRepository();
  const subscriptionService = new SubscriptionService(repository, (id, title, body) => notifications.notify(id, title, body), new OwnerDirectory(users), payments);

  return {
    importGate,
    notifications,
    subscriptionService,
    subscriptionController: new SubscriptionController(subscriptionService),
    internalSubscriptionController: new InternalSubscriptionController(subscriptionOperations(subscriptionService, new PlanPaymentsService(repository))),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
    /** What another service being down can leave half done. */
    jobs: () => [new NotificationRelay(notifications, Logger, env.NOTIFICATION_RELAY_INTERVAL_MS)],
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotSubscriptionDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotSubscriptionDependencies ??= build(getEnv()));
