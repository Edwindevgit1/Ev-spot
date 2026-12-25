import { registerAs } from "@nestjs/config";
import { IsInt, IsOptional, Min } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { ChargingConfig } from "./charging-config.type";

class EnvironmentVariablesValidator {
  @Min(0)
  @IsInt()
  @IsOptional()
  REPORT_RETRY_INTERVAL_MS?: number;
}

export default registerAs<ChargingConfig>("charging", () => ({
  reportRetryIntervalMs: validateConfig(process.env, EnvironmentVariablesValidator).REPORT_RETRY_INTERVAL_MS ?? 5_000,
}));
