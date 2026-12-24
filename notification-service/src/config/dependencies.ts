/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { HealthController } from "@/controllers/health.controller";
import { InternalController } from "@/controllers/internal.controller";
import { NotificationController } from "@/controllers/notification.controller";
import { StreamController } from "@/controllers/stream.controller";
import type { IMailer } from "@/interfaces/service/email/IMailer";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { InternalServiceMiddleware } from "@/middlewares/internalService.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { NotificationRepository } from "@/repositories/notification/notification.repository";
import { TokenService } from "@/services/auth/token.service";
import { ConsoleMailer } from "@/services/email/console.mailer";
import { EmailService } from "@/services/email/email.service";
import { MemoryMailer } from "@/services/email/memory.mailer";
import { SmtpMailer } from "@/services/email/smtp.mailer";
import { LiveHub } from "@/services/live/liveHub";
import { NoticeConsumer } from "@/services/notification/noticeConsumer";
import { NotificationService } from "@/services/notification/notification.service";
import { UserServiceClient } from "@/services/user/userService.client";
import { Logger } from "@/utils/logger";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function createMailer(env: Env): IMailer {
  const smtp = env.SMTP_HOST ? new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_FROM }) : null;
  // Tests without a mail server read the emails from memory. The end-to-end tests run their own mail server.
  if (env.isTest) return smtp ?? new MemoryMailer();
  // Development always prints the email to the terminal, even when SMTP sends the real one too.
  return new ConsoleMailer(smtp, !env.isProd);
}

function build(env: Env) {
  const liveHub = new LiveHub();
  const notifications = new NotificationService(new NotificationRepository(), liveHub);
  const mailer = createMailer(env);
  return {
    mailer,
    liveHub,
    /** Started once the database answers: see instrumentation.node.ts. */
    noticeConsumer: env.RABBITMQ_URL ? new NoticeConsumer(env.RABBITMQ_URL, notifications, Logger) : undefined,
    streamController: new StreamController(liveHub),
    notificationController: new NotificationController(notifications),
    internalController: new InternalController(notifications, new EmailService(mailer)),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY)),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotNotificationDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and every route must share one LiveHub. */
export const getDependencies = (): Dependencies => (holder.__evspotNotificationDependencies ??= build(getEnv()));
