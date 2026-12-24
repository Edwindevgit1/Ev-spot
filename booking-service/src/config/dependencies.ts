/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * What other services hold (balances, commission, plans, cars, bookable stations) comes through CoreClient.
 */
import { HealthController } from "@/controllers/health.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { ChargerAvailabilityController } from "@/modules/availability/controllers/chargerAvailability.controller";
import { ChargerAvailabilityService } from "@/modules/availability/services/chargerAvailability.service";
import { BookingController } from "@/modules/booking/controllers/booking.controller";
import { ChatLinkController } from "@/modules/chatLink/controllers/chatLink.controller";
import { ChatLinkService } from "@/modules/chatLink/services/chatLink.service";
import { InternalServiceMiddleware } from "@/middlewares/internalService.middleware";
import { ChargingLinkController } from "@/modules/chargingLink/controllers/chargingLink.controller";
import { ChargingLinkService } from "@/modules/chargingLink/services/chargingLink.service";
import { OwnerBookingController } from "@/modules/booking/controllers/ownerBooking.controller";
import { ExpiryReconciler } from "@/modules/booking/jobs/expiryReconciler";
import { HoldReconciler } from "@/modules/booking/jobs/holdReconciler";
import { OrphanReconciler } from "@/modules/booking/jobs/orphanReconciler";
import { BookingRepository } from "@/modules/booking/repositories/booking.repository";
import { BookingRequestRepository } from "@/modules/booking/repositories/bookingRequest.repository";
import { BookingService } from "@/modules/booking/services/booking.service";
import { OwnerBookingService } from "@/modules/booking/services/ownerBooking.service";
import { NotificationRelay } from "@/modules/notification/notificationRelay";
import { NotificationService } from "@/modules/notification/notification.service";
import { NotificationServiceClient } from "@/modules/notification/notificationService.client";
import { bookingAdapter, walkInAdapter } from "@/modules/payment/energyPayment.adapters";
import { EnergyPaymentService } from "@/modules/payment/energyPayment.service";
import { EnergyPaymentReconciler } from "@/modules/payment/energyPaymentReconciler";
import { PaymentAttentionService } from "@/modules/payment/paymentAttention.service";
import { StuckPaymentController } from "@/modules/payment/stuckPayment.controller";
import { StuckPaymentService } from "@/modules/payment/stuckPayment.service";
import { OwnerWalkInController } from "@/modules/walkin/controllers/ownerWalkIn.controller";
import { WalkInController } from "@/modules/walkin/controllers/walkIn.controller";
import { WalkInRepository } from "@/modules/walkin/repositories/walkIn.repository";
import { OwnerWalkInService } from "@/modules/walkin/services/ownerWalkIn.service";
import { WalkInService } from "@/modules/walkin/services/walkIn.service";
import { TokenService } from "@/services/auth/token.service";
import { CoreClient } from "@/services/clients/core.client";
import { CustomerDirectory } from "@/services/clients/customerDirectory";
import { UserServiceClient } from "@/services/clients/userService.client";
import { ImportGate } from "@/services/migration/importGate";
import { ReportingController } from "@/modules/reporting/reporting.controller";
import { reportingOperations } from "@/modules/reporting/reporting.operations";
import { UserBookingsController } from "@/modules/reporting/userBookings.controller";
import { Logger } from "@/shared/utils/logger";
import { NoticePublisher } from "@/utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "booking", Logger) : undefined;
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const core = new CoreClient(env.INTERNAL_SERVICE_KEY, env.WALLET_SERVICE_URL, env.PAYMENT_SERVICE_URL, env.SUBSCRIPTION_SERVICE_URL, env.STATION_SERVICE_URL, users);
  const importGate = new ImportGate(env.LEGACY_DATA === "none");
  const customers = new CustomerDirectory(users);
  const notificationService = new NotificationService(new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher));
  const notify = (id: string, title: string, body: string) => notificationService.notify(id, title, body);
  const ownerSubscribed = (ownerId: unknown) => core.ownerSubscribed(String(ownerId));

  const bookings = new BookingRepository(customers);
  const requests = new BookingRequestRepository();
  const walkIns = new WalkInRepository(customers);

  // The driver's payment for the energy and the owner's payout, for bookings and walk-ins.
  const energyPayments = new EnergyPaymentService([bookingAdapter, walkInAdapter], core.wallet, core.commission, notify);
  const bookingService = new BookingService(bookings, core.wallet, core.cars, core.stations, notify, core.commission, requests, energyPayments);
  const ownerBookingService = new OwnerBookingService(bookings, core.stations, bookingService, notify, ownerSubscribed);
  const walkInService = new WalkInService(walkIns, core.cars, core.stations, notify, energyPayments, customers);
  const ownerWalkInService = new OwnerWalkInService(walkIns, core.stations, bookings, notify, ownerSubscribed);
  // What the charging service asks: what is charging on a charger, and the energy a charger measured.
  const chargingLinkService = new ChargingLinkService(bookings, walkIns, core.stations, ownerBookingService, ownerWalkInService);
  // The owner's energy correction and the admin's write-off of a stuck payment.
  const stuckPaymentService = new StuckPaymentService([bookingAdapter, walkInAdapter], core.stations, energyPayments, notify);
  // What the chat service asks: whose booking or walk-in a conversation is about.
  const chatLinkService = new ChatLinkService(bookings, walkIns, core.stations, customers);
  /** Display names for the admin's payment list: names only. */
  const driverNames = async (ids: string[]) => new Map([...(await customers.customers(ids))].map(([id, c]) => [id, c.name]));
  const paymentAttention = new PaymentAttentionService([bookingAdapter, walkInAdapter], driverNames);

  return {
    core,
    importGate,
    reportingController: new ReportingController(reportingOperations()),
    userBookingsController: new UserBookingsController(users, bookings),
    notificationService,
    bookingService,
    energyPayments,
    stuckPaymentService,
    bookingController: new BookingController(bookingService),
    chargingLinkController: new ChargingLinkController(chargingLinkService),
    chatLinkController: new ChatLinkController(chatLinkService),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    ownerBookingController: new OwnerBookingController(ownerBookingService),
    walkInController: new WalkInController(walkInService),
    ownerWalkInController: new OwnerWalkInController(ownerWalkInService),
    stuckPaymentController: new StuckPaymentController(stuckPaymentService, ownerBookingService, ownerWalkInService, paymentAttention),
    // Charger availability reads each module's own data. It writes nothing and triggers no clean-up.
    chargerAvailabilityController: new ChargerAvailabilityController(
      new ChargerAvailabilityService({
        findStations: (ids) => core.stations.findApprovedByIds(ids),
        findCar: (userId, carId) => core.cars.findOwned(userId, carId),
        activeBookings: (ids, now) => bookings.activeAtStations(ids, now),
        occupyingWalkIns: (ids) => walkIns.occupyingAtStations(ids),
      }),
    ),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
    /** The background sweeps: everything a crash or a service being down can leave half done. */
    jobs: () => [
      // Orphan bookings are cleaned up.
      new OrphanReconciler(bookingService, Logger, env.SWEEP_INTERVAL_MS),
      // Energy payments and owner payouts that a crash left half done are finished.
      new EnergyPaymentReconciler(energyPayments, Logger, env.SWEEP_INTERVAL_MS),
      // Bookings nobody answered before their slot began are closed and refunded.
      new ExpiryReconciler(bookingService, Logger, env.SWEEP_INTERVAL_MS),
      // Booking fees taken for a request that never finished are settled or returned.
      new HoldReconciler(new BookingRepository(), requests, core.wallet, Logger, env.SWEEP_INTERVAL_MS, undefined, () => importGate.isReady()),
      // Notices that did not reach the notification service are sent again.
      new NotificationRelay(notificationService, Logger, env.NOTIFICATION_RELAY_INTERVAL_MS),
    ],
  };
}

export type Dependencies = ReturnType<typeof build>;

const cache = globalThis as unknown as { bookingService?: Dependencies };
/** Built on first use, and kept: one per process, however Next.js loads the routes. */
export const getDependencies = (): Dependencies => (cache.bookingService ??= build(getEnv()));
