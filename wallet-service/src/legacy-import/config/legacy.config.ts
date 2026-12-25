import { registerAs } from "@nestjs/config";
import { IsIn, IsOptional } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { LegacyConfig } from "./legacy-config.type";

class EnvironmentVariablesValidator {
  /** "none": there was never an older database to import. Otherwise nothing is served until the import has run. */
  @IsIn(["none"], { message: 'LEGACY_DATA can only be "none"' })
  @IsOptional()
  LEGACY_DATA?: string;
}

export default registerAs<LegacyConfig>("legacy", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return { noLegacyData: env.LEGACY_DATA === "none" };
});
