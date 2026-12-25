import { registerAs } from "@nestjs/config";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, Min, MinLength } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { PaymentsConfig } from "./payments-config.type";

/**
 * Signs payments while payments are simulated and no secret is set. It is public (it is here), so it must never verify
 * anything where simulation is off.
 */
export const DEV_PAYMENT_SECRET = "evspot-development-payment-secret";

class EnvironmentVariablesValidator {
  /** "true" turns on test plan payments and the development payment secret. Off unless set, and refused in production. */
  @Satisfies((simulated) => simulated !== "true" || !isProduction(), "PAYMENTS_SIMULATED cannot be true in production")
  @IsIn(["true", "false"])
  @IsOptional()
  PAYMENTS_SIMULATED?: string;

  @Satisfies(
    (secret, env) => env.PAYMENTS_SIMULATED === "true" || secret !== DEV_PAYMENT_SECRET,
    "PAYMENT_GATEWAY_SECRET is the public development secret, which is only allowed while payments are simulated",
  )
  @MinLength(16, { message: "PAYMENT_GATEWAY_SECRET must be at least 16 characters" })
  @IsOptional()
  PAYMENT_GATEWAY_SECRET?: string;

  @Min(0)
  @IsInt()
  @Type(() => Number)
  @IsOptional()
  SWEEP_INTERVAL_MS?: number;
}

export default registerAs<PaymentsConfig>("payments", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  const simulated = env.PAYMENTS_SIMULATED === "true";
  return { simulated, gatewaySecret: env.PAYMENT_GATEWAY_SECRET ?? (simulated ? DEV_PAYMENT_SECRET : undefined), sweepIntervalMs: env.SWEEP_INTERVAL_MS ?? 60_000 };
});
