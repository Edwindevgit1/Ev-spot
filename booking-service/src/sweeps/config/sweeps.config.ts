import { registerAs } from "@nestjs/config";
import { IsInt, IsOptional, Min } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { SweepsConfig } from "./sweeps-config.type";

class EnvironmentVariablesValidator {
  @Min(0)
  @IsInt()
  @IsOptional()
  SWEEP_INTERVAL_MS?: number;
}

export default registerAs<SweepsConfig>("sweeps", () => ({ intervalMs: validateConfig(process.env, EnvironmentVariablesValidator).SWEEP_INTERVAL_MS ?? 60_000 }));
