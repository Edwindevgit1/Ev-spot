import { registerAs } from "@nestjs/config";
import { IsInt, IsOptional, IsString, Min } from "class-validator";
import validateConfig from "../../utils/validate-config";
import { RequiredInProduction } from "../../utils/validators/required-in-production.validator";
import type { MailConfig } from "./mail-config.type";

class EnvironmentVariablesValidator {
  @IsString()
  @RequiredInProduction()
  SMTP_HOST?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  SMTP_PORT?: number;

  @IsString()
  @IsOptional()
  SMTP_USER?: string;

  @IsString()
  @IsOptional()
  SMTP_PASS?: string;

  @IsString()
  @IsOptional()
  SMTP_FROM?: string;
}

export default registerAs<MailConfig>("mail", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? 587,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM ?? "EV Spot <no-reply@evspot.local>",
  };
});
