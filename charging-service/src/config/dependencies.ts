/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { ChargerController } from "@/controllers/charger.controller";
import { ChargingController } from "@/controllers/charging.controller";
import { HealthController } from "@/controllers/health.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { ChargerMiddleware } from "@/middlewares/charger.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { ChargerRepository } from "@/repositories/charger.repository";
import { ChargingRecordRepository } from "@/repositories/chargingRecord.repository";
import { TokenService } from "@/services/auth/token.service";
import { ChargingService } from "@/services/charging/charging.service";
import { BookingClient } from "@/services/clients/booking.client";
import { UserServiceClient } from "@/services/clients/userService.client";
import { EnergyReporter } from "@/services/report/energyReporter";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const records = new ChargingRecordRepository();
  const booking = new BookingClient(env.BOOKING_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  const energyReporter = new EnergyReporter(records, booking);
  const chargingService = new ChargingService(records, booking, energyReporter);
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  return {
    energyReporter,
    chargerController: new ChargerController(chargingService),
    chargingController: new ChargingController(chargingService),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    chargerMiddleware: new ChargerMiddleware(new ChargerRepository()),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotChargingDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotChargingDependencies ??= build(getEnv()));
