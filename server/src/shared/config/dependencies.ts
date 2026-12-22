/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middleware (take services).
 */
import { env } from "./env.js";
import { StationEventsController } from "../../modules/station/controllers/stationEvents.controller.js";
import { StationMapController } from "../../modules/station/controllers/stationMap.controller.js";
import { StationRepository } from "../../modules/station/repositories/station.repository.js";
import { StationMapService } from "../../modules/station/services/stationMap.service.js";
import { StationSyncService } from "../../modules/station/services/stationSync.service.js";
import { AuthMiddleware } from "../middlewares/auth.middleware.js";
import { UserRepository } from "../../modules/auth/repositories/user/user.repository.js";
import { TokenService } from "../../modules/auth/services/auth/token.service.js";
import { AccountSyncService } from "../../modules/user/services/accountSync.service.js";
import { AccountEventsController } from "../../modules/user/controllers/accountEvents.controller.js";
import { NotificationServiceClient } from "../../modules/user/services/notificationService.client.js";
import { NotificationService } from "../../modules/user/services/notification.service.js";
import { AdminUserRepository } from "../../modules/admin/repositories/adminUser.repository.js";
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
import { ChargerAvailabilityController } from "../../modules/availability/controllers/chargerAvailability.controller.js";
import { ChargerAvailabilityService } from "../../modules/availability/services/chargerAvailability.service.js";

const userRepository = new UserRepository();
const tokenService = new TokenService(env.JWT_ACCESS_SECRET);

/** Notices go to the notification service (notification-service/), through an outbox here. */
export const notificationService = new NotificationService(new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.internalServiceKey));
const routingService = new OsrmRoutingService(env.OSRM_URL, env.OSRM_WALKING_URL ?? env.OSRM_URL);

export const authMiddleware = new AuthMiddleware(tokenService, (userId) => userRepository.findById(userId));
/** The user service keeps this server's copy of accounts up to date; account changes become notifications here. */
export const accountEventsController = new AccountEventsController(new AccountSyncService((id, title, body) => notificationService.notify(id, title, body)));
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

export const stationMapController = new StationMapController(new StationMapService(new StationRepository()));
/** The station service (station-service/) owns stations; this server keeps a copy and tells the owner what changed. */
export const stationEventsController = new StationEventsController(new StationSyncService((id, title, body) => notificationService.notify(id, title, body)));

// Charger availability reads each module's own data through its repository. It writes nothing and triggers no clean-up.
export const chargerAvailabilityController = new ChargerAvailabilityController(
  new ChargerAvailabilityService({
    findStations: (ids) => new StationRepository().findApprovedByIds(ids),
    findCar: (userId, carId) => new CarRepository().findOwned(userId, carId),
    activeBookings: (ids, now) => new BookingRepository().activeAtStations(ids, now),
    occupyingWalkIns: (ids) => walkInRepository.occupyingAtStations(ids),
  }),
);
