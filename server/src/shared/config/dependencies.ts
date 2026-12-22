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
import { BookingRepository } from "../../modules/booking/repositories/booking.repository.js";
import { BookingLinkController } from "../../modules/bookingLink/controllers/bookingLink.controller.js";
import { coreOperations } from "../../modules/bookingLink/services/coreOperations.js";
import { CarController } from "../../modules/car/controllers/car.controller.js";
import { CarRepository } from "../../modules/car/repositories/car.repository.js";
import { CarService } from "../../modules/car/services/car.service.js";
import { FavoriteController } from "../../modules/favorite/controllers/favorite.controller.js";
import { FavoriteRepository } from "../../modules/favorite/repositories/favorite.repository.js";
import { FavoriteService } from "../../modules/favorite/services/favorite.service.js";
import { WalletController } from "../../modules/wallet/controllers/wallet.controller.js";
import { WalletRepository } from "../../modules/wallet/repositories/wallet.repository.js";
import { WalletService } from "../../modules/wallet/services/wallet.service.js";
import { SubscriptionController } from "../../modules/subscription/controllers/subscription.controller.js";
import { SubscriptionRepository } from "../../modules/subscription/repositories/subscription.repository.js";
import { CommissionService } from "../../modules/subscription/services/commission.service.js";
import { SignedPaymentGateway } from "../../modules/subscription/services/paymentGateway.js";
import { ownerHasLiveSubscription } from "../../modules/subscription/services/ownerAccess.js";
import { SubscriptionService } from "../../modules/subscription/services/subscription.service.js";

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
export const carController = new CarController(new CarService(new CarRepository(), (type) => new StationRepository().findApprovedWithConnector(type)));
export const favoriteController = new FavoriteController(new FavoriteService(new FavoriteRepository(), (stationIds) => new StationRepository().findApprovedByIds(stationIds)));

export const stationMapController = new StationMapController(new StationMapService(new StationRepository()));
/** The station service (station-service/) owns stations; this server keeps a copy and tells the owner what changed. */
export const stationEventsController = new StationEventsController(new StationSyncService((id, title, body) => notificationService.notify(id, title, body)));

/** What the booking service (booking-service/) asks of this server: see coreOperations. */
export const bookingLinkController = new BookingLinkController(
  coreOperations({
    wallet: walletService,
    commission: commissionService,
    cars: new CarRepository(),
    stations: new StationRepository(),
    ownerSubscribed: (id) => ownerHasLiveSubscription(id),
  }),
);
