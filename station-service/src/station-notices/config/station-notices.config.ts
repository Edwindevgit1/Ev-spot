import { registerAs } from "@nestjs/config";
import { IsInt, IsOptional, Min } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { StationNoticesConfig } from "./station-notices-config.type";

class EnvironmentVariablesValidator {
  @Min(0)
  @IsInt()
  @IsOptional()
  SYNC_INTERVAL_MS?: number;
}

export default registerAs<StationNoticesConfig>("stationNotices", () => ({
  retryIntervalMs: validateConfig(process.env, EnvironmentVariablesValidator).SYNC_INTERVAL_MS ?? 5_000,
}));
