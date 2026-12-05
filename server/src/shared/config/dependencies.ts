/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middleware (take services).
 */
import { AuthController } from "../../modules/auth/controllers/auth.controller.js";
import { env } from "./env.js";
import { jwtConfig } from "./jwt.js";
import { AuthMiddleware } from "../middlewares/auth.middleware.js";
import { SessionRepository } from "../../modules/auth/repositories/session/session.repository.js";
import { UserRepository } from "../../modules/auth/repositories/user/user.repository.js";
import { PendingSignupRepository } from "../../modules/auth/repositories/pending-signup/pendingSignup.repository.js";
import { PasswordResetRepository } from "../../modules/auth/repositories/password-reset/passwordReset.repository.js";
import { AuthService } from "../../modules/auth/services/auth/auth.service.js";
import { BcryptPasswordHasher } from "../../modules/auth/services/auth/bcryptPasswordHasher.js";
import { TokenService } from "../../modules/auth/services/auth/token.service.js";
import { OtpService } from "../../modules/auth/services/otp/otp.service.js";
import { ConsoleMailer, type IMailer, MemoryMailer, SmtpMailer } from "../../modules/notifications/index.js";
import { NotificationController } from "../../modules/user/controllers/notification.controller.js";
import { NotificationRepository } from "../../modules/user/repositories/notification.repository.js";
import { NotificationService } from "../../modules/user/services/notification.service.js";
import { UserController } from "../../modules/user/controllers/user.controller.js";
import { UserProfileRepository } from "../../modules/user/repositories/userProfile.repository.js";
import { UserService } from "../../modules/user/services/user.service.js";
import { AdminController } from "../../modules/admin/controllers/admin.controller.js";
import { AdminOwnerRepository } from "../../modules/admin/repositories/adminOwner.repository.js";
import { AdminService } from "../../modules/admin/services/admin.service.js";
import { MapController } from "../../modules/map/controllers/map.controller.js";
import { OsrmRoutingService } from "../../modules/map/services/osrm.routing.service.js";
import { GoogleVerifier } from "../../modules/auth/services/google/google.verifier.js";

/** Tests read codes from this mailer. Production sends through SMTP. Development prints codes to the terminal (and sends if SMTP is set). */
const smtp = env.SMTP_HOST
  ? new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_FROM })
  : null;
// Development always prints the code to the terminal, even when SMTP sends the real email too.
export const mailer: IMailer & Partial<MemoryMailer> = env.isTest ? new MemoryMailer() : new ConsoleMailer(smtp, !env.isProd);

const userRepository = new UserRepository();
const pendingSignupRepository = new PendingSignupRepository();
const passwordResetRepository = new PasswordResetRepository();
const sessionRepository = new SessionRepository();
const tokenService = new TokenService(jwtConfig);
const passwordHasher = new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS);
const otpService = new OtpService(jwtConfig.accessSecret);

const googleVerifier = new GoogleVerifier(env.GOOGLE_CLIENT_ID);

const authService = new AuthService(userRepository, pendingSignupRepository, passwordResetRepository, sessionRepository, tokenService, passwordHasher, otpService, mailer, googleVerifier, jwtConfig.refreshExpiresInDays, (user) => notificationService.notify(user._id.toString(), "Welcome to EV Spot", "Find a charger near you on the map, and book your hours."));

const notificationService = new NotificationService(new NotificationRepository());
const userService = new UserService(new UserProfileRepository());
const adminService = new AdminService(new AdminOwnerRepository(), (id, title, body) => notificationService.notify(id, title, body));
const routingService = new OsrmRoutingService(env.OSRM_URL);

export const authController = new AuthController(authService);
export const authMiddleware = new AuthMiddleware(tokenService);
export const notificationController = new NotificationController(notificationService);
export const userController = new UserController(userService);
export const adminController = new AdminController(adminService);
export const mapController = new MapController(routingService);
