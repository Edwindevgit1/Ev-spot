import { registerAs } from "@nestjs/config";
import { IsIn, IsOptional } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { WalletsConfig } from "./wallets-config.type";

class EnvironmentVariablesValidator {
  /** "true" allows test top-ups. Off unless set, and refused in production. */
  @Satisfies((value) => value !== "true" || !isProduction(), "PAYMENTS_SIMULATED cannot be true in production")
  @IsIn(["true", "false"], { message: 'PAYMENTS_SIMULATED can only be "true" or "false"' })
  @IsOptional()
  PAYMENTS_SIMULATED?: string;
}

export default registerAs<WalletsConfig>("wallets", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return { testTopUps: env.PAYMENTS_SIMULATED === "true" };
});
