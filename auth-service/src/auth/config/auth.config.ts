import { registerAs } from "@nestjs/config";
import { Type } from "class-transformer";
import { IsDefined, IsInt, IsOptional, IsString, Max, Min, MinLength } from "class-validator";
import validateConfig from "../../utils/validate-config";
import type { AuthConfig } from "./auth-config.type";

/** The numbers name their type, because admin:create reads this without a build: tsx leaves out the types of the fields. */
class EnvironmentVariablesValidator {
  @MinLength(32, { message: "JWT_ACCESS_SECRET must be at least 32 characters" })
  @IsDefined({ message: "JWT_ACCESS_SECRET is required" })
  JWT_ACCESS_SECRET: string;

  @Min(1)
  @IsInt()
  @IsOptional()
  @Type(() => Number)
  ACCESS_TTL_MIN?: number;

  @Min(1)
  @IsInt()
  @IsOptional()
  @Type(() => Number)
  REFRESH_TTL_DAYS?: number;

  @Max(15)
  @Min(4)
  @IsInt()
  @IsOptional()
  @Type(() => Number)
  BCRYPT_SALT_ROUNDS?: number;

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_ID?: string;
}

export default registerAs<AuthConfig>("auth", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return {
    accessSecret: env.JWT_ACCESS_SECRET,
    accessTtlMinutes: env.ACCESS_TTL_MIN ?? 15,
    refreshTtlDays: env.REFRESH_TTL_DAYS ?? 7,
    bcryptSaltRounds: env.BCRYPT_SALT_ROUNDS ?? 12,
    googleClientId: env.GOOGLE_CLIENT_ID,
  };
});
