/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middleware (take services).
 */
import { AuthController } from "../../modules/auth/controllers/auth.controller.js";
import { env } from "./env.js";
import { jwtConfig } from "./jwt.js";
import { WELCOME_MESSAGES } from "../constants/messages.js";
import { StationController } from "../../modules/station/controllers/station.controller.js";
import { StationRepository } from "../../modules/station/repositories/station.repository.js";
import { StationService } from "../../modules/station/services/station.service.js";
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
import { AdminUserRepository } from "../../modules/admin/repositories/adminUser.repository.js";
import { AdminService } from "../../modules/admin/services/admin.service.js";
import { AdminActivityService } from "../../modules/admin/services/adminActivity.service.js";
import { AdminActivityController } from "../../modules/admin/controllers/adminActivity.controller.js";
import { AdminDashboardController } from "../../modules/admin/controllers/adminDashboard.controller.js";
import { AdminDashboardRepository } from "../../modules/admin/repositories/adminDashboard.repository.js";
import { AdminDashboardService } from "../../modules/admin/services/adminDashboard.service.js";
import { MapController } from "../../modules/map/controllers/map.controller.js";
import { OsrmRoutingService } from "../../modules/map/services/osrm.routing.service.js";
import { CarController } from "../../modules/car/controllers/car.controller.js";
import { CarRepository } from "../../modules/car/repositories/car.repository.js";
import { CarService } from "../../modules/car/services/car.service.js";
import { WalkInController } from "../../modules/walkin/controllers/walkIn.controller.js";
import { OwnerWalkInController } from "../../modules/walkin/controllers/ownerWalkIn.controller.js";
import { WalkInRepository } from "../../modules/walkin/repositories/walkIn.repository.js";
import { WalkInService } from "../../modules/walkin/services/walkIn.service.js";
import { OwnerWalkInService } from "../../modules/walkin/services/ownerWalkIn.service.js";
import { FavoriteController } from "../../modules/favorite/controllers/favorite.controller.js";
import { FavoriteRepository } from "../../modules/favorite/repositories/favorite.repository.js";
import { FavoriteService } from "../../modules/favorite/services/favorite.service.js";
import { WalletController } from "../../modules/wallet/controllers/wallet.controller.js";
import { WalletRepository } from "../../modules/wallet/repositories/wallet.repository.js";
import { WalletService } from "../../modules/wallet/services/wallet.service.js";
import { BookingController } from "../../modules/booking/controllers/booking.controller.js";
import { BookingRequestRepository } from "../../modules/booking/repositories/bookingRequest.repository.js";
import { BookingRepository } from "../../modules/booking/repositories/booking.repository.js";
import { BookingService } from "../../modules/booking/services/booking.service.js";
import { OwnerBookingController } from "../../modules/booking/controllers/ownerBooking.controller.js";
import { OwnerBookingService } from "../../modules/booking/services/ownerBooking.service.js";
import { SubscriptionController } from "../../modules/subscription/controllers/subscription.controller.js";
import { SubscriptionRepository } from "../../modules/subscription/repositories/subscription.repository.js";
import { CommissionService } from "../../modules/subscription/services/commission.service.js";
import { StuckPaymentService } from "../../modules/payment/stuckPayment.service.js";
import { StuckPaymentController } from "../../modules/payment/stuckPayment.controller.js";
import { User } from "../../modules/auth/models/user/user.model.js";
import { PaymentAttentionService } from "../../modules/payment/paymentAttention.service.js";
import { EnergyPaymentService } from "../../modules/payment/energyPayment.service.js";
import { bookingAdapter, walkInAdapter } from "../../modules/payment/energyPayment.adapters.js";
import { SignedPaymentGateway } from "../../modules/subscription/services/paymentGateway.js";
import { ownerHasLiveSubscription } from "../../modules/subscription/services/ownerAccess.js";
import { SubscriptionService } from "../../modules/subscription/services/subscription.service.js";
import { GoogleVerifier } from "../../modules/auth/services/google/google.verifier.js";
import { ChargerAvailabilityController } from "../../modules/availability/controllers/chargerAvailability.controller.js";
import { ChargerAvailabilityService } from "../../modules/availability/services/chargerAvailability.service.js";

/** Tests read codes from this mailer. Production sends through SMTP. Development prints codes to the terminal (and sends if SMTP is set). */
const smtp = env.SMTP_HOST ? new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_FROM }) : null;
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

const authService = new AuthService(
  userRepository,
  pendingSignupRepository,
  passwordResetRepository,
  sessionRepository,
  tokenService,
  passwordHasher,
  otpService,
  mailer,
  googleVerifier,
  jwtConfig.refreshExpiresInDays,
  (user) =>
    user.role === "owner"
      ? notificationService.notify(user._id.toString(), WELCOME_MESSAGES.OWNER_TITLE, WELCOME_MESSAGES.OWNER_BODY)
      : notificationService.notify(user._id.toString(), WELCOME_MESSAGES.DRIVER_TITLE, WELCOME_MESSAGES.DRIVER_BODY),
);

const notificationService = new NotificationService(new NotificationRepository());
const userService = new UserService(new UserProfileRepository());
const adminService = new AdminService(
  new AdminOwnerRepository(),
  new AdminUserRepository(),
  (id, title, body) => notificationService.notify(id, title, body),
  (userId) => sessionRepository.revokeAllForUser(userId),
);
const routingService = new OsrmRoutingService(env.OSRM_URL, env.OSRM_WALKING_URL ?? env.OSRM_URL);

export const authController = new AuthController(authService);
export const authMiddleware = new AuthMiddleware(tokenService, (userId) => userRepository.findById(userId));
export const notificationController = new NotificationController(notificationService);
export const userController = new UserController(userService);
export const adminController = new AdminController(adminService);
export const mapController = new MapController(routingService);
export const walletService = new WalletService(new WalletRepository(), env.paymentsSimulated);
export const walletController = new WalletController(walletService);
export const adminActivityController = new AdminActivityController(new AdminActivityService(new AdminUserRepository(), new CarRepository(), new BookingRepository(), new WalletRepository()));
export const adminDashboardController = new AdminDashboardController(new AdminDashboardService(new AdminDashboardRepository()));
const notify = (id: string, title: string, body: string) => notificationService.notify(id, title, body);
const subscriptionRepository = new SubscriptionRepository();
// Only while payments are simulated is there a built-in secret to sign test payments with. See env.ts.
const paymentGateway = new SignedPaymentGateway(env.paymentSecret);
const commissionService = new CommissionService(subscriptionRepository, env.paymentsSimulated);
const subscriptionService = new SubscriptionService(subscriptionRepository, paymentGateway, notify, (id) => userRepository.findById(id), env.paymentsSimulated, walletService);
export const subscriptionController = new SubscriptionController(subscriptionService);
/** Plan payments from the wallet that a crash left half done: see WalletPlanReconciler. */
export const walletPlanPayments = subscriptionService.walletPayments!;
// The driver's payment for the energy and the owner's payout, for bookings and walk-ins (Phase 7a). Swept by EnergyPaymentReconciler.
export const energyPayments = new EnergyPaymentService([bookingAdapter, walkInAdapter], walletService, commissionService, notify);
export const bookingService = new BookingService(
  new BookingRepository(),
  walletService,
  new CarRepository(),
  new StationRepository(),
  notify,
  commissionService,
  new BookingRequestRepository(),
  energyPayments,
);
export const bookingController = new BookingController(bookingService);
const ownerBookingService = new OwnerBookingService(new BookingRepository(), new StationRepository(), bookingService, notify, (id) => ownerHasLiveSubscription(id));
export const ownerBookingController = new OwnerBookingController(ownerBookingService);
export const carController = new CarController(new CarService(new CarRepository(), (type) => new StationRepository().findApprovedWithConnector(type)));
const walkInRepository = new WalkInRepository();
export const walkInController = new WalkInController(new WalkInService(walkInRepository, new CarRepository(), new StationRepository(), notify, energyPayments));
const ownerWalkInService = new OwnerWalkInService(walkInRepository, new StationRepository(), new BookingRepository(), notify, (id) => ownerHasLiveSubscription(id));
export const ownerWalkInController = new OwnerWalkInController(ownerWalkInService);
// Phase 7e: the owner's energy correction and the admin's write-off of a stuck payment (bookings and walk-ins).
export const stuckPaymentService = new StuckPaymentService([bookingAdapter, walkInAdapter], new StationRepository(), energyPayments, notify);
/** Display names for the admin's payment list: names only. */
const driverNames = async (ids: string[]): Promise<Map<string, string>> => new Map((await User.find({ _id: { $in: ids } }).select("name")).map((u) => [u._id.toString(), u.name]));
const paymentAttention = new PaymentAttentionService([bookingAdapter, walkInAdapter], driverNames);
export const stuckPaymentController = new StuckPaymentController(stuckPaymentService, ownerBookingService, ownerWalkInService, paymentAttention);
export const favoriteController = new FavoriteController(new FavoriteService(new FavoriteRepository(), (stationIds) => new StationRepository().findApprovedByIds(stationIds)));

export const stationController = new StationController(new StationService(new StationRepository(), userRepository, (id, title, body) => notificationService.notify(id, title, body)));

// Charger availability reads each module's own data through its repository. It writes nothing and triggers no clean-up.
export const chargerAvailabilityController = new ChargerAvailabilityController(
  new ChargerAvailabilityService({
    findStations: (ids) => new StationRepository().findApprovedByIds(ids),
    findCar: (userId, carId) => new CarRepository().findOwned(userId, carId),
    activeBookings: (ids, now) => new BookingRepository().activeAtStations(ids, now),
    occupyingWalkIns: (ids) => walkInRepository.occupyingAtStations(ids),
  }),
);
