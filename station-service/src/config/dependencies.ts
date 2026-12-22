/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { HealthController } from "@/controllers/health.controller";
import { StationController } from "@/controllers/station.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { StationRepository } from "@/repositories/station/station.repository";
import { TokenService } from "@/services/auth/token.service";
import { ServerClient } from "@/services/clients/server.client";
import { UserServiceClient } from "@/services/clients/userService.client";
import { StationService } from "@/services/station/station.service";
import { StationSync } from "@/services/sync/stationSync";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const stations = new StationRepository();
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const stationSync = new StationSync(stations, new ServerClient(env.SERVER_URL, env.INTERNAL_SERVICE_KEY));
  return {
    stationSync,
    stationController: new StationController(new StationService(stations, users, stationSync)),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotStationDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotStationDependencies ??= build(getEnv()));
