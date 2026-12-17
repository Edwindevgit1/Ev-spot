import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Application } from "express";
import helmet from "helmet";
import { env } from "./shared/config/env.js";
import { COMMON_MESSAGES } from "./shared/constants/messages.js";
import { ERROR_CODES } from "./shared/constants/errorCodes.js";
import { ROUTES } from "./shared/constants/routes.js";
import { StatusCode } from "./shared/constants/statusCode.js";
import { AppError } from "./shared/errors/AppError.js";
import { agentServiceIdentity } from "./shared/middlewares/agentService.middleware.js";
import { errorMiddleware } from "./shared/middlewares/error.middleware.js";
import adminRoutes from "./modules/admin/routes/admin.route.js";
import mapRoutes from "./modules/map/routes/map.route.js";
import accountEventsRoutes from "./modules/user/routes/accountEvents.route.js";
import userRoutes from "./modules/user/routes/user.route.js";
import stationRoutes from "./modules/station/routes/station.route.js";
import carRoutes from "./modules/car/routes/car.route.js";
import favoriteRoutes from "./modules/favorite/routes/favorite.route.js";
import walkInRoutes from "./modules/walkin/routes/walkIn.route.js";
import ownerWalkInRoutes from "./modules/walkin/routes/ownerWalkIn.route.js";
import walletRoutes from "./modules/wallet/routes/wallet.route.js";
import ownerWalletRoutes from "./modules/wallet/routes/ownerWallet.route.js";
import bookingRoutes from "./modules/booking/routes/booking.route.js";
import ownerSubscriptionRoutes from "./modules/subscription/routes/ownerSubscription.route.js";
import webhookRoutes from "./modules/subscription/routes/webhook.route.js";
import ownerBookingRoutes from "./modules/booking/routes/ownerBooking.route.js";

export default class App {
  public app: Application;

  constructor() {
    this.app = express();
    this.middleware();
    this.routes();
    this.errorHandler();
  }

  private middleware(): void {
    this.app.disable("x-powered-by");
    // req.ip is the client address a trusted proxy reported (TRUST_PROXY: 1 hop in production by default, none in
    // development), never one the client wrote into X-Forwarded-For itself.
    this.app.set("trust proxy", env.trustProxy);

    this.app.use(helmet());
    // Only the configured web origins may call with cookies. Everything else is refused.
    this.app.use(cors({ origin: env.clientOrigins, credentials: true }));
    // The raw bytes are kept for webhooks: a signature is computed over exactly what the gateway sent.
    this.app.use(
      express.json({
        limit: "10kb",
        verify: (req, _res, buf) => {
          (req as { rawBody?: Buffer }).rawBody = buf;
        },
      }),
    );
    this.app.use(cookieParser());
    // Marks calls from the agent service (shared key), so they are rate-limited per driver. Grants nothing else.
    this.app.use(agentServiceIdentity(env.agentServiceKey));
  }

  private routes(): void {
    this.app.use(ROUTES.BASE.INTERNAL, accountEventsRoutes);
    this.app.use(ROUTES.BASE.USER, userRoutes);
    this.app.use(ROUTES.BASE.ADMIN, adminRoutes);
    this.app.use(ROUTES.BASE.MAP, mapRoutes);
    this.app.use(ROUTES.BASE.STATIONS, stationRoutes);
    this.app.use(ROUTES.BASE.CARS, carRoutes);
    this.app.use(ROUTES.BASE.FAVORITES, favoriteRoutes);
    this.app.use(ROUTES.BASE.WALK_INS, walkInRoutes);
    this.app.use(ROUTES.BASE.OWNER_WALK_INS, ownerWalkInRoutes);
    this.app.use(ROUTES.BASE.WALLET, walletRoutes);
    this.app.use(ROUTES.BASE.OWNER_WALLET, ownerWalletRoutes);
    this.app.use(ROUTES.BASE.BOOKINGS, bookingRoutes);
    this.app.use(ROUTES.BASE.OWNER_BOOKINGS, ownerBookingRoutes);
    this.app.use(ROUTES.BASE.OWNER_SUBSCRIPTION, ownerSubscriptionRoutes);
    this.app.use(ROUTES.BASE.WEBHOOKS, webhookRoutes);
    this.app.get(ROUTES.BASE.HEALTH, (_req, res) => {
      res.status(StatusCode.OK).json({ success: true, message: "EV Spot server is live", data: { service: "ev-spot-server", status: "ok" } });
    });
    this.app.use((_req, _res, next) => next(new AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)));
  }

  private errorHandler(): void {
    this.app.use(errorMiddleware);
  }
}
