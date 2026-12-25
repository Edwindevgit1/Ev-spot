import { registerAs } from "@nestjs/config";
import { IsDefined, MinLength } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { AuthConfig } from "./auth-config.type";

class EnvironmentVariablesValidator {
  @MinLength(32, { message: "JWT_ACCESS_SECRET must be at least 32 characters" })
  @IsDefined({ message: "JWT_ACCESS_SECRET is required" })
  JWT_ACCESS_SECRET: string;
}

export default registerAs<AuthConfig>("auth", () => ({ accessSecret: validateConfig(process.env, EnvironmentVariablesValidator).JWT_ACCESS_SECRET }));
