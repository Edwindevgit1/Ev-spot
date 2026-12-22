import { WalletPlanReconciler } from "./modules/subscription/services/walletPlanReconciler.js";
import "dotenv/config";
import { createServer, type Server } from "node:http";
import App from "./app.js";
import ConnectDB from "./shared/config/db.js";
import { env } from "./shared/config/env.js";
import { Logger } from "./shared/utils/logger.js";
import { Booking } from "./modules/booking/models/booking.model.js";
import { ensureWalkInIndexes } from "./modules/walkin/models/walkIn.model.js";
import { ExpiryReconciler } from "./modules/booking/jobs/expiryReconciler.js";
import { HoldReconciler } from "./modules/booking/jobs/holdReconciler.js";
import { BookingRepository } from "./modules/booking/repositories/booking.repository.js";
import { BookingRequestRepository } from "./modules/booking/repositories/bookingRequest.repository.js";
import { OrphanReconciler } from "./modules/booking/jobs/orphanReconciler.js";
import { EnergyPaymentReconciler } from "./modules/payment/energyPaymentReconciler.js";
import { ensureEnergyPaymentIndexes } from "./modules/payment/energyPayment.indexes.js";
import { NotificationRelay } from "./modules/user/jobs/notificationRelay.js";
import { bookingService, energyPayments, notificationService, walletService, walletPlanPayments } from "./shared/config/dependencies.js";
import { ensureMoneyIndexes } from "./shared/config/moneyIndexes.js";

class ServerApp {
  private _server: Server;
  private _db: ConnectDB;

  constructor() {
    this._server = createServer(new App().app);
    this._db = new ConnectDB();
  }

  public async start(): Promise<void> {
    // Connect first: a service that cannot reach its database should not accept traffic.
    await this._db.connect();
    // Bookings are locked per charger slot now. This drops the old per-station index and builds the new one.
    await Booking.syncIndexes().catch((e) => Logger.warn("Could not sync the booking indexes", e));
    // The walk-in request-key index (one walk-in per driver and key). Only adds what is missing; drops nothing. No catch: if
    // it cannot be built or is not as required, start() fails before listen() and the process exits (see below).
    await ensureWalkInIndexes();
    // Likewise the unique indexes of the wallet and of plan payments and revenue: without them money can be counted twice.
    await ensureMoneyIndexes();
    // The sweeps' indexes for energy payments (additive; see ensureEnergyPaymentIndexes). A gap is logged, never fatal.
    await ensureEnergyPaymentIndexes()
      .then((missing) => missing.length > 0 && Logger.warn("Energy payment indexes are missing", { missing }))
      .catch((e) => Logger.warn("Could not build the energy payment indexes", e));
    this._server.listen(env.PORT, () => {
      Logger.info(`listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
    });

    // Orphan bookings are cleaned up on a timer: see OrphanReconciler.
    const reconciler = new OrphanReconciler(bookingService, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    reconciler.start();
    // Energy payments and owner payouts that a crash left half done are finished on a timer too: see EnergyPaymentReconciler.
    const paymentReconciler = new EnergyPaymentReconciler(energyPayments, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    paymentReconciler.start();
    // Bookings nobody answered before their slot began are closed and refunded on a timer too: see ExpiryReconciler.
    const expiry = new ExpiryReconciler(bookingService, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    expiry.start();
    // Booking fees taken for a request that never finished are settled or returned: see HoldReconciler.
    const holds = new HoldReconciler(new BookingRepository(), new BookingRequestRepository(), walletService, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    holds.start();

    // Plan payments from the wallet that stopped half way are finished on a timer too: see WalletPlanReconciler.
    const planPayments = new WalletPlanReconciler(walletPlanPayments, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    planPayments.start();

    // Notices that did not reach the notification service (it was down) are sent again: see NotificationRelay.
    const notices = new NotificationRelay(notificationService, Logger, env.NOTIFICATION_RELAY_INTERVAL_MS);
    notices.start();

    const shutdown = async () => {
      reconciler.stop();
      paymentReconciler.stop();
      expiry.stop();
      holds.stop();
      planPayments.stop();
      notices.stop();
      this._server.close();
      await this._db.disconnect();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }
}

new ServerApp().start().catch((e) => {
  Logger.error("Failed to start", e);
  process.exit(1);
});
