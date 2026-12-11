import "dotenv/config";
import { createServer, type Server } from "node:http";
import App from "./app.js";
import ConnectDB from "./shared/config/db.js";
import { env } from "./shared/config/env.js";
import { Logger } from "./shared/utils/logger.js";
import { Booking } from "./modules/booking/models/booking.model.js";
import { ensureWalkInIndexes } from "./modules/walkin/models/walkIn.model.js";
import { OrphanReconciler } from "./modules/booking/jobs/orphanReconciler.js";
import { EnergyPaymentReconciler } from "./modules/payment/energyPaymentReconciler.js";
import { ensureEnergyPaymentIndexes } from "./modules/payment/energyPayment.indexes.js";
import { bookingService, energyPayments } from "./shared/config/dependencies.js";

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

    const shutdown = async () => {
      reconciler.stop();
      paymentReconciler.stop();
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
