/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { HealthController } from "@/controllers/health.controller";
import { FavoriteController } from "@/controllers/favorite.controller";
import { InternalController } from "@/controllers/internal.controller";
import { MapController } from "@/controllers/map.controller";
import { StationController } from "@/controllers/station.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { InternalServiceMiddleware } from "@/middlewares/internalService.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { FavoriteRepository } from "@/repositories/favorite/favorite.repository";
import { StationRepository } from "@/repositories/station/station.repository";
import { TokenService } from "@/services/auth/token.service";
import { NotificationClient } from "@/services/clients/notification.client";
import { SubscriptionClient } from "@/services/clients/subscription.client";
import { UserServiceClient } from "@/services/clients/userService.client";
import { StationService } from "@/services/station/station.service";
import { StationDirectory } from "@/services/directory/stationDirectory";
import { FavoriteService } from "@/services/favorite/favorite.service";
import { OwnerStanding } from "@/services/internal/ownerStanding";
import { stationOperations } from "@/services/internal/stationOperations";
import { NearbyStationsService } from "@/services/map/nearbyStations.service";
import { OsrmRoutingService } from "@/services/map/osrmRouting.service";
import { StationNotices } from "@/services/notice/stationNotices";
import { Logger } from "@/utils/logger";
import { NoticePublisher } from "@/utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "station", Logger) : undefined;
  const stations = new StationRepository();
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const subscriptions = new SubscriptionClient(env.SUBSCRIPTION_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const stationNotices = new StationNotices(stations, new NotificationClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher), subscriptions);
  // What drivers can see and book.
  const directory = new StationDirectory(new OwnerStanding(subscriptions, users));
  const routing = new OsrmRoutingService(env.OSRM_URL, env.OSRM_WALKING_URL);
  return {
    stationNotices,
    stationController: new StationController(new StationService(stations, users, stationNotices)),
    mapController: new MapController(directory, routing, new NearbyStationsService(users, directory)),
    favoriteController: new FavoriteController(new FavoriteService(new FavoriteRepository(), directory)),
    internalController: new InternalController(stationOperations(directory)),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotStationDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotStationDependencies ??= build(getEnv()));
