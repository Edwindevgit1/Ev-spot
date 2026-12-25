import { registerAs } from "@nestjs/config";
import { IsOptional } from "class-validator";
import validateConfig from "../../utils/validate-config";
import { IsAddress } from "../../utils/validators/is-address.validator";
import type { NoticesConfig } from "./notices-config.type";

class EnvironmentVariablesValidator {
  @IsAddress(["amqp", "amqps"], { message: "RABBITMQ_URL must be an amqp:// or amqps:// address" })
  @IsOptional()
  RABBITMQ_URL?: string;
}

export default registerAs<NoticesConfig>("notices", () => ({ rabbitmqUrl: validateConfig(process.env, EnvironmentVariablesValidator).RABBITMQ_URL }));
