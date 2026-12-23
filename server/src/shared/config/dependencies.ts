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
import { PaymentClient } from "../../modules/paymentLink/payment.client.js";
import { OwnerAccess } from "../../modules/subscriptionLink/ownerAccess.js";
import { SubscriptionClient } from "../../modules/subscriptionLink/subscription.client.js";
import { WalletClient } from "../../modules/walletLink/wallet.client.js";

const userRepository = new UserRepository();
const tokenService = new TokenService(env.JWT_ACCESS_SECRET);

/** Notices go to the notification service (notification-service/), through an outbox here. */
export const notificationService = new NotificationService(new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.internalServiceKey));
const routingService = new OsrmRoutingService(env.OSRM_URL, env.OSRM_WALKING_URL ?? env.OSRM_URL);

export const authMiddleware = new AuthMiddleware(tokenService, (userId) => userRepository.findById(userId));
/** The user service keeps this server's copy of accounts up to date; account changes become notifications here. */
export const accountEventsController = new AccountEventsController(new AccountSyncService((id, title, body) => notificationService.notify(id, title, body)));
export const mapController = new MapController(routingService);
/** The wallet service (wallet-service/) holds every balance; this server only asks it. */
export const walletService = new WalletClient(env.WALLET_SERVICE_URL, env.internalServiceKey);
/** The payment service (payment-service/) holds plan payments and the platform's commission; this server only asks it. */
const paymentService = new PaymentClient(env.PAYMENT_SERVICE_URL, env.internalServiceKey);
/** The subscription service (subscription-service/) holds plans and who has one; this server only asks it. */
const subscriptionService = new SubscriptionClient(env.SUBSCRIPTION_SERVICE_URL, env.internalServiceKey);
/** This server's copy of stations, less the ones whose owner has no live plan. */
export const stationRepository = new StationRepository(new OwnerAccess(subscriptionService));
export const adminActivityController = new AdminActivityController(new AdminActivityService(new AdminUserRepository(), new CarRepository(), new BookingRepository(), walletService));
export const adminDashboardController = new AdminDashboardController(new AdminDashboardService(new AdminDashboardRepository(paymentService)));
export const carController = new CarController(new CarService(new CarRepository(), (type) => stationRepository.findApprovedWithConnector(type)));
export const favoriteController = new FavoriteController(new FavoriteService(new FavoriteRepository(), (stationIds) => stationRepository.findApprovedByIds(stationIds)));

export const stationMapController = new StationMapController(new StationMapService(stationRepository));
/** The station service (station-service/) owns stations; this server keeps a copy and tells the owner what changed. */
export const stationEventsController = new StationEventsController(new StationSyncService((id, title, body) => notificationService.notify(id, title, body)));

/** What the booking service (booking-service/) asks of this server: see coreOperations. */
export const bookingLinkController = new BookingLinkController(
  coreOperations({
    wallet: walletService,
    cars: new CarRepository(),
    stations: stationRepository,
  }),
);
