import { type ArgumentMetadata, HttpStatus, Injectable, type ValidationError, ValidationPipe } from "@nestjs/common";
import type { ValidatorOptions } from "class-validator";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "./app-error";
import { isStrict } from "./validators/strict.decorator";

const invalid = (errors: Record<string, string>): AppError => new AppError(COMMON_MESSAGES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, errors);

/** The first thing wrong with a field, or with something inside it. */
const firstMessage = (error: ValidationError): string => Object.values(error.constraints ?? {})[0] ?? (error.children?.[0] ? firstMessage(error.children[0]) : "Not valid.");

/**
 * Checks what a request sends against its DTO, and hands the controller the checked value: trimmed, with defaults filled in.
 * The answer names one message for each field. class-validator runs a field's decorators from the last to the first, so the
 * rule to report first (is it there at all?) stands nearest to the field.
 */
@Injectable()
export class AppValidationPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      stopAtFirstError: true,
      // Also a DTO that a decorator of ours fills, such as @QueryFields().
      validateCustomDecorators: true,
      exceptionFactory: (errors) => invalid(Object.fromEntries(errors.map((e) => [e.property, firstMessage(e)]))),
    });
  }

  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    const { type, metatype } = metadata;
    if (type === "body") {
      const isDto = !!metatype && metatype !== Object;
      // class-validator finds nothing wrong with a list, whatever is in it, nor with no body for a DTO whose fields are all optional.
      if (value === undefined ? isDto : typeof value !== "object" || value === null || Array.isArray(value)) throw invalid({ body: "Send a JSON object." });
      // The one unknown field that class-transformer leaves out without a word.
      if (isDto && isStrict(metatype.prototype as object) && value && Object.hasOwn(value, "__proto__")) throw invalid({ body: "Unknown field." });
    }
    return await super.transform(value, metadata);
  }

  protected override validate(object: object, options?: ValidatorOptions): Promise<ValidationError[]> | ValidationError[] {
    return super.validate(object, { ...options, forbidNonWhitelisted: isStrict(object) });
  }
}
