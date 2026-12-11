import "dotenv/config";
import { createServer, type Server } from "node:http";
import App from "./app.js";
import ConnectDB from "./shared/config/db.js";
import { env } from "./shared/config/env.js";
import { Logger } from "./shared/utils/logger.js";
import { Booking } from "./modules/booking/models/booking.model.js";
import { OrphanReconciler } from "./modules/booking/jobs/orphanReconciler.js";
import { bookingService } from "./shared/config/dependencies.js";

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
    this._server.listen(env.PORT, () => {
      Logger.info(`listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
    });

    // Orphan bookings are cleaned up on a timer: see OrphanReconciler.
    const reconciler = new OrphanReconciler(bookingService, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    reconciler.start();

    const shutdown = async () => {
      reconciler.stop();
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
