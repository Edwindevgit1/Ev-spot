import { registerAs } from "@nestjs/config";
import { IsOptional, MinLength } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { IsAddress } from "../../utils/validators/is-address.validator";
import { RequiredInProduction } from "../../utils/validators/required-in-production.validator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { ClientsConfig } from "./clients-config.type";

/** The same public value as in the other services, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

/** For light use only, and for driving only; host your own in production. */
const PUBLIC_OSRM_URL = "https://router.project-osrm.org";

class EnvironmentVariablesValidator {
  @IsAddress()
  @RequiredInProduction()
  USER_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  SUBSCRIPTION_SERVICE_URL?: string;

  @IsAddress()
  @RequiredInProduction()
  NOTIFICATION_SERVICE_URL?: string;

  @Satisfies((key) => !isProduction() || key !== DEV_INTERNAL_SERVICE_KEY, "INTERNAL_SERVICE_KEY is the public development key")
  @MinLength(32, { message: "INTERNAL_SERVICE_KEY must be at least 32 characters" })
  @RequiredInProduction()
  INTERNAL_SERVICE_KEY?: string;

  @IsAddress()
  @IsOptional()
  OSRM_URL?: string;

  @IsAddress()
  @IsOptional()
  OSRM_WALKING_URL?: string;
}

const address = (value: string | undefined, otherwise: string): string => (value ?? otherwise).replace(/\/$/, "");

export default registerAs<ClientsConfig>("clients", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return {
    userServiceUrl: address(env.USER_SERVICE_URL, "http://localhost:4004"),
    subscriptionServiceUrl: address(env.SUBSCRIPTION_SERVICE_URL, "http://localhost:4011"),
    notificationServiceUrl: address(env.NOTIFICATION_SERVICE_URL, "http://localhost:4005"),
    internalServiceKey: env.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
    osrmUrl: address(env.OSRM_URL, PUBLIC_OSRM_URL),
    osrmWalkingUrl: address(env.OSRM_WALKING_URL ?? env.OSRM_URL, PUBLIC_OSRM_URL),
  };
});
