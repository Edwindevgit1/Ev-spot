import { registerAs } from "@nestjs/config";
import { IsInt, IsOptional, Min } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { NotificationsConfig } from "./notifications-config.type";

class EnvironmentVariablesValidator {
  @Min(0)
  @IsInt()
  @IsOptional()
  NOTIFICATION_RELAY_INTERVAL_MS?: number;
}

export default registerAs<NotificationsConfig>("notifications", () => ({
  relayIntervalMs: validateConfig(process.env, EnvironmentVariablesValidator).NOTIFICATION_RELAY_INTERVAL_MS ?? 5_000,
}));
