/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { AuthController } from "@/controllers/auth.controller";
import { HealthController } from "@/controllers/health.controller";
import { InternalController } from "@/controllers/internal.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { InternalServiceMiddleware } from "@/middlewares/internalService.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { PasswordResetRepository } from "@/repositories/passwordReset/passwordReset.repository";
import { PendingSignupRepository } from "@/repositories/pendingSignup/pendingSignup.repository";
import { SessionRepository } from "@/repositories/session/session.repository";
import { UserRepository } from "@/repositories/user/user.repository";
import { AuthService } from "@/services/auth/auth.service";
import { BcryptPasswordHasher } from "@/services/auth/bcryptPasswordHasher";
import { GoogleVerifier } from "@/services/auth/google.verifier";
import { OtpService } from "@/services/auth/otp.service";
import { TokenService } from "@/services/auth/token.service";
import { type IMailer, MemoryMailer, NotificationServiceMailer } from "@/services/email";
import { UserServiceClient } from "@/services/user/userService.client";
import { AuthCookies } from "@/utils/authCookies";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function createMailer(env: Env): IMailer {
  // The integration tests read the codes from memory. Everywhere else the notification service sends them (in development
  // it prints them to its terminal).
  return env.MAILER === "memory" ? new MemoryMailer() : new NotificationServiceMailer(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
}

function build(env: Env) {
  const userRepository = new UserRepository(new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY));
  const sessionRepository = new SessionRepository();
  const tokenService = new TokenService({ accessSecret: env.JWT_ACCESS_SECRET, accessExpiresInMinutes: env.ACCESS_TTL_MIN });
  const mailer = createMailer(env);

  const authService = new AuthService(
    userRepository,
    new PendingSignupRepository(),
    new PasswordResetRepository(),
    sessionRepository,
    tokenService,
    new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS),
    new OtpService(env.JWT_ACCESS_SECRET),
    mailer,
    new GoogleVerifier(env.GOOGLE_CLIENT_ID),
    env.REFRESH_TTL_DAYS,
  );

  return {
    mailer,
    tokenService,
    authController: new AuthController(authService, new AuthCookies(env.isProd, env.ACCESS_TTL_MIN, env.REFRESH_TTL_DAYS)),
    healthController: new HealthController(new ConnectDB()),
    internalController: new InternalController(authService),
    authMiddleware: new AuthMiddleware(tokenService, (userId) => userRepository.findById(userId)),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotAuthDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotAuthDependencies ??= build(getEnv()));
