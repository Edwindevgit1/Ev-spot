import { applyDecorators } from "@nestjs/common";
import { IsDefined, ValidateIf } from "class-validator";
import { isProduction } from "../environment";

/** For an environment variable that has a development default, but must be set in production. */
export const RequiredInProduction = (): PropertyDecorator =>
  applyDecorators(
    ValidateIf((_env: object, value: unknown) => value !== undefined || isProduction()),
    IsDefined({ message: ({ property }) => `${property} is required in production` }),
  );
