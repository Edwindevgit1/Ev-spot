import { registerAs } from "@nestjs/config";
import { IsIn, IsOptional } from "class-validator";
import { isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { MailerConfig } from "./mailer-config.type";

class EnvironmentVariablesValidator {
  @Satisfies((kind) => !isProduction() || kind !== "memory", "MAILER=memory is for tests only")
  @IsIn(["service", "memory"])
  @IsOptional()
  MAILER?: MailerConfig["kind"];
}

export default registerAs<MailerConfig>("mailer", () => ({ kind: validateConfig(process.env, EnvironmentVariablesValidator).MAILER ?? "service" }));
