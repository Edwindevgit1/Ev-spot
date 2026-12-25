import { registerAs } from "@nestjs/config";
import { MinLength } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { IsAddress } from "../../utils/validators/is-address.validator";
import { RequiredInProduction } from "../../utils/validators/required-in-production.validator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { ClientsConfig } from "./clients-config.type";

/** The same public value as in the other services, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

class EnvironmentVariablesValidator {
  @IsAddress()
  @RequiredInProduction()
  USER_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  WALLET_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  SUBSCRIPTION_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  NOTIFICATION_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  STATION_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  BOOKING_SERVICE_URL?: string;

  @Satisfies((key) => !isProduction() || key !== DEV_INTERNAL_SERVICE_KEY, "INTERNAL_SERVICE_KEY is the public development key")
  @MinLength(32, { message: "INTERNAL_SERVICE_KEY must be at least 32 characters" })
  @RequiredInProduction()
  INTERNAL_SERVICE_KEY?: string;
}

const address = (value: string | undefined, port: number): string => (value ?? `http://localhost:${port}`).replace(/\/$/, "");

export default registerAs<ClientsConfig>("clients", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return {
    userServiceUrl: address(env.USER_SERVICE_URL, 4004),
    walletServiceUrl: address(env.WALLET_SERVICE_URL, 4009),
    subscriptionServiceUrl: address(env.SUBSCRIPTION_SERVICE_URL, 4011),
    notificationServiceUrl: address(env.NOTIFICATION_SERVICE_URL, 4005),
    stationServiceUrl: address(env.STATION_SERVICE_URL, 4006),
    bookingServiceUrl: address(env.BOOKING_SERVICE_URL, 4007),
    internalServiceKey: env.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
  };
});
