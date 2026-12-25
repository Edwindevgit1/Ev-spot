import { registerAs } from "@nestjs/config";
import { IsOptional, IsString } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { DatabaseConfig } from "./database-config.type";

class EnvironmentVariablesValidator {
  /** This service's own database. No other service connects to it. */
  @IsString()
  @IsOptional()
  DATABASE_URL?: string;
}

export default registerAs<DatabaseConfig>("database", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return { url: env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/subscription_db" };
});
