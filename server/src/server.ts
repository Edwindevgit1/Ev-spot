import { WalletPlanReconciler } from "./modules/subscription/services/walletPlanReconciler.js";
import "dotenv/config";
import { createServer, type Server } from "node:http";
import App from "./app.js";
import ConnectDB from "./shared/config/db.js";
import { env } from "./shared/config/env.js";
import { Logger } from "./shared/utils/logger.js";
import { Booking } from "./modules/booking/models/booking.model.js";
import { WalkIn } from "./modules/walkin/models/walkIn.model.js";
import { Station } from "./modules/station/models/station.model.js";
import { NotificationRelay } from "./modules/user/jobs/notificationRelay.js";
import { notificationService, walletPlanPayments } from "./shared/config/dependencies.js";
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
    // Bookings, walk-ins and stations here are read-only copies of the other services'. This drops the unique indexes an
    // earlier version built on them, which would refuse a copy that arrives before the one that frees its slot or code.
    for (const copy of [Booking, WalkIn, Station]) await copy.syncIndexes().catch((e) => Logger.warn("Could not sync the copy's indexes", { copy: copy.modelName, reason: (e as Error).name }));
    // The unique indexes of the wallet and of plan payments and revenue: without them money can be counted twice.
    await ensureMoneyIndexes();
    this._server.listen(env.PORT, () => {
      Logger.info(`listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
    });

    // Plan payments from the wallet that stopped half way are finished on a timer too: see WalletPlanReconciler.
    const planPayments = new WalletPlanReconciler(walletPlanPayments, Logger, env.ORPHAN_SWEEP_INTERVAL_MS);
    planPayments.start();

    // Notices that did not reach the notification service (it was down) are sent again: see NotificationRelay.
    const notices = new NotificationRelay(notificationService, Logger, env.NOTIFICATION_RELAY_INTERVAL_MS);
    notices.start();

    const shutdown = async () => {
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
