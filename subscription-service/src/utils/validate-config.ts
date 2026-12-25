import { type ClassConstructor, plainToInstance } from "class-transformer";
import { type ValidationError, validateSync } from "class-validator";

const messages = (errors: ValidationError[]): string[] => errors.flatMap((e) => Object.values(e.constraints ?? {}));

/**
 * Checks the environment variables a config needs. Throws with what is wrong with which variable, never with its value.
 * An empty variable counts as one that is not set.
 */
function validateConfig<T extends object>(config: Record<string, string | undefined>, envVariablesClass: ClassConstructor<T>): T {
  const set = Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined && value !== ""));
  const validatedConfig = plainToInstance(envVariablesClass, set, { enableImplicitConversion: true });
  const errors = validateSync(validatedConfig, { skipMissingProperties: false, stopAtFirstError: true });
  if (errors.length > 0) throw new Error(`Invalid environment: ${messages(errors).join("; ")}`);
  return validatedConfig;
}

export default validateConfig;
