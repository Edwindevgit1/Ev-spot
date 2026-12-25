import { registerAs } from "@nestjs/config";
import { IsOptional, MinLength } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { AgentConfig } from "./agent-config.type";

/** The same public value as in the agent service, so they work together in development without any setup. */
const DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production";

class EnvironmentVariablesValidator {
  @Satisfies((key) => !isProduction() || key !== DEV_AGENT_SERVICE_KEY, "AGENT_SERVICE_KEY is the public development key")
  @MinLength(32, { message: "AGENT_SERVICE_KEY must be at least 32 characters" })
  @IsOptional()
  AGENT_SERVICE_KEY?: string;
}

export default registerAs<AgentConfig>("agent", () => ({
  serviceKey: validateConfig(process.env, EnvironmentVariablesValidator).AGENT_SERVICE_KEY ?? (isProduction() ? undefined : DEV_AGENT_SERVICE_KEY),
}));
