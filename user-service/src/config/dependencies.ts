/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { AdminAccountController } from "@/controllers/adminAccount.controller";
import { CarController } from "@/controllers/car.controller";
import { HealthController } from "@/controllers/health.controller";
import { InternalController } from "@/controllers/internal.controller";
import { ProfileController } from "@/controllers/profile.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { InternalServiceMiddleware } from "@/middlewares/internalService.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { CarRepository } from "@/repositories/car/car.repository";
import { UserRepository } from "@/repositories/user/user.repository";
import { AdminAccountService } from "@/services/admin/adminAccount.service";
import { TokenService } from "@/services/auth/token.service";
import { AuthServiceClient } from "@/services/clients/authService.client";
import { NotificationClient } from "@/services/clients/notification.client";
import { CarService } from "@/services/car/car.service";
import { AccountNotices } from "@/services/notice/accountNotices";
import { AccountService } from "@/services/user/account.service";
import { ProfileService } from "@/services/user/profile.service";
import { Logger } from "@/utils/logger";
import { NoticePublisher } from "@/utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "user", Logger) : undefined;
  const users = new UserRepository();
  const authService = new AuthServiceClient(env.AUTH_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const accountNotices = new AccountNotices(users, new NotificationClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher));
  const accounts = new AccountService(users, accountNotices);

  return {
    accountNotices,
    profileController: new ProfileController(new ProfileService(users, authService, accountNotices)),
    adminAccountController: new AdminAccountController(new AdminAccountService(users, authService, accountNotices)),
    internalController: new InternalController(accounts),
    carController: new CarController(new CarService(new CarRepository()), accounts),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotUserDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotUserDependencies ??= build(getEnv()));
