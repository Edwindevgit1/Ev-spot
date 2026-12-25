/*
 * This service's own objects, made by hand beside the running app's: a second worker, one with a clock of its own, or one
 * that stops at a chosen step. They are the real classes (so a test can break a step of both through the prototype) over the
 * same tables; only what a test chooses is an argument here.
 */
import { ConfigService } from "@nestjs/config";
import { BookingsService } from "../../src/bookings/bookings.service";
import { ExpiryReconcilerService } from "../../src/bookings/expiry-reconciler.service";
import { HoldReconcilerService } from "../../src/bookings/hold-reconciler.service";
import type { BookingRepository as BookingRepositoryPort } from "../../src/bookings/infrastructure/persistence/booking.repository";
import { BookingRequestRepository as BookingRequestRepositoryPort } from "../../src/bookings/infrastructure/persistence/booking-request.repository";
import { BookingRelationalRepository } from "../../src/bookings/infrastructure/persistence/relational/repositories/booking.repository";
import { BookingRequestRelationalRepository } from "../../src/bookings/infrastructure/persistence/relational/repositories/booking-request.repository";
import { OrphanReconcilerService } from "../../src/bookings/orphan-reconciler.service";
import { CustomerDirectoryService } from "../../src/clients/user/customer-directory.service";
import { WalletClient } from "../../src/clients/wallet/wallet.client";
import type { AllConfigType } from "../../src/config/config.type";
import type { Collection } from "../../src/database/collection";
import type { PayableSession } from "../../src/energy-payments/domain/payable-session";
import { EnergyPaymentReconcilerService } from "../../src/energy-payments/energy-payment-reconciler.service";
import { EnergyPaymentService as RealEnergyPaymentService } from "../../src/energy-payments/energy-payment.service";
import { listPendingObligations as listObligations } from "../../src/energy-payments/pending-obligations";
import type { SessionAdapter } from "../../src/energy-payments/session-adapters";
import { bookingRules, walkInRules } from "../../src/energy-payments/session-rules";
import { StuckPaymentService as RealStuckPaymentService } from "../../src/energy-payments/stuck-payment.service";
import { HousekeepingService } from "../../src/housekeeping/housekeeping.service";
import { ImportGateService } from "../../src/legacy-import/import-gate.service";
import { BookingMetaRelationalRepository } from "../../src/legacy-import/infrastructure/persistence/relational/repositories/booking-meta.repository";
import { NotificationOutboxRepository } from "../../src/notifications/infrastructure/persistence/notification-outbox.repository";
import type { SweepLogger } from "../../src/sweeps/sweep-failure";
import { Booking, BookingMeta, BookingRequest, WalkIn } from "./booking-models";
import { database, running } from "./running";

type Made<Instance, Args extends unknown[]> = { new (...args: Args): Instance; prototype: Instance };
/** The real class, made from other arguments. */
const made = <Instance extends object, Args extends unknown[]>(Real: { prototype: object }, make: (...args: Args) => Instance) =>
  new Proxy(Real, { construct: (_target, args) => make(...(args as Args)) }) as unknown as Made<Instance, Args>;

const config = (values: Partial<AllConfigType>) => new ConfigService<AllConfigType>(values);
type Notify = (userId: string, title: string, body: string) => Promise<void>;

export const BookingRepository = made(BookingRelationalRepository, () => new BookingRelationalRepository(Booking, running(CustomerDirectoryService)));
export const BookingRequestRepository = made(BookingRequestRelationalRepository, () => new BookingRequestRelationalRepository(BookingRequest));
export { BookingsService as BookingService };

/* ---------------------------------------------------------------- energy payments */

export const bookingAdapter: SessionAdapter = { ...bookingRules, model: Booking as unknown as Collection<PayableSession> };
export const walkInAdapter: SessionAdapter = { ...walkInRules, model: WalkIn as unknown as Collection<PayableSession> };

type EnergyArgs = ConstructorParameters<typeof RealEnergyPaymentService>;
/** The wallet and the commission are the other services' real ones, called here without the network between. */
export const EnergyPaymentService = made(
  RealEnergyPaymentService,
  (adapters: SessionAdapter[], wallet: object, commission: object, notify: Notify, options?: EnergyArgs[4]) =>
    new RealEnergyPaymentService(adapters, wallet as EnergyArgs[1], commission as EnergyArgs[2], { notify } as EnergyArgs[3], options),
);
export type EnergyPaymentService = RealEnergyPaymentService;

type StuckArgs = ConstructorParameters<typeof RealStuckPaymentService>;
export const StuckPaymentService = made(
  RealStuckPaymentService,
  (adapters: SessionAdapter[], stations: object, engine: RealEnergyPaymentService, notify: Notify, options?: StuckArgs[4]) =>
    new RealStuckPaymentService(adapters, stations as StuckArgs[1], engine, { notify } as StuckArgs[3], options),
);
export type StuckPaymentService = RealStuckPaymentService;

/* ---------------------------------------------------------------- sweeps */

/** What a test listens with. A sweep uses only a part of it. */
type Listener = SweepLogger & { info?: unknown };
interface Timer {
  onApplicationBootstrap(): void;
  beforeApplicationShutdown(): void;
}
/** Nest starts and stops a sweep's timer in the running app; a test does it by hand. */
const byHand = <T extends Timer>(sweep: T, logger: Listener, now?: () => Date): T & { start(): void; stop(): void } =>
  Object.assign(sweep, { logger, start: () => sweep.onApplicationBootstrap(), stop: () => sweep.beforeApplicationShutdown() }, now && { now });
const every = (intervalMs: number) => config({ sweeps: { intervalMs } });

export const ExpiryReconciler = made(ExpiryReconcilerService, (service: Pick<BookingsService, "expireStale">, logger: Listener, intervalMs: number) =>
  byHand(new ExpiryReconcilerService(service as BookingsService, every(intervalMs)), logger),
);
export const OrphanReconciler = made(OrphanReconcilerService, (service: Pick<BookingsService, "reconcileOrphans">, logger: Listener, intervalMs: number) =>
  byHand(new OrphanReconcilerService(service as BookingsService, every(intervalMs)), logger),
);
export const EnergyPaymentReconciler = made(EnergyPaymentReconcilerService, (service: RealEnergyPaymentService, logger: Listener, intervalMs: number) =>
  byHand(new EnergyPaymentReconcilerService(service, every(intervalMs)), logger),
);
export const HoldReconciler = made(
  HoldReconcilerService,
  (bookings: BookingRepositoryPort, requests: BookingRequestRepositoryPort, wallet: object, logger: Listener, intervalMs: number, now?: () => Date, ready?: () => Promise<boolean>) =>
    byHand(new HoldReconcilerService(bookings, requests, wallet as WalletClient, { isReady: ready ?? (() => Promise.resolve(true)) } as ImportGateService, every(intervalMs)), logger, now),
);

export const ImportGate = made(ImportGateService, (noLegacyData: boolean) => new ImportGateService(new BookingMetaRelationalRepository(BookingMeta), config({ legacy: { noLegacyData } })));

/** What the service's clean-up timer does. */
export const purgeExpired = (now?: Date): Promise<void> => new HousekeepingService(running(BookingRequestRepositoryPort), running(NotificationOutboxRepository)).purgeExpired(now);

/** The report of `npm run obligations:report`. */
export const listPendingObligations = (now?: Date, stuckAfterMs?: number) => listObligations(database(), () => running(WalletClient).openHolds(), now, stuckAfterMs);
