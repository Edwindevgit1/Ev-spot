import { registerAs } from "@nestjs/config";
import { IsEnum, IsIn, IsInt, IsOptional, Max, Min } from "class-validator";
import { currentEnvironment } from "../utils/environment";
import validateConfig from "../utils/validate-config";
import { type AppConfig, LOG_LEVELS, type LogLevel } from "./app-config.type";

enum Environment {
  Development = "development",
  Production = "production",
  Test = "test",
}

class EnvironmentVariablesValidator {
  /** Production: rate limits on, every setting required. */
  @IsEnum(Environment)
  APP_ENV: Environment;

  @IsInt()
  @Min(0)
  @Max(65535)
  @IsOptional()
  PORT?: number;

  @IsIn(LOG_LEVELS)
  @IsOptional()
  LOG_LEVEL?: LogLevel;

  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  TRUST_PROXY_HOPS?: number;

  @IsInt()
  @Min(0)
  @IsOptional()
  KEEP_ALIVE_TIMEOUT?: number;
}

export default registerAs<AppConfig>("app", () => {
  const env = validateConfig({ ...process.env, APP_ENV: currentEnvironment() }, EnvironmentVariablesValidator);
  return {
    environment: env.APP_ENV,
    name: "ev-spot-notification-service",
    port: env.PORT ?? 4005,
    logLevel: env.LOG_LEVEL ?? "info",
    trustProxyHops: env.TRUST_PROXY_HOPS ?? 1,
    keepAliveTimeout: env.KEEP_ALIVE_TIMEOUT,
  };
});
