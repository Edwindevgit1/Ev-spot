import { createParamDecorator, type ExecutionContext, HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "./app-error";

/** As `@Body()`, for a request that may come without one: the DTO is then empty. */
export const OptionalBody = createParamDecorator((_data: unknown, context: ExecutionContext): object => {
  const body: unknown = context.switchToHttp().getRequest<Request>().body;
  if (body === undefined) return {};
  if (typeof body === "object" && body !== null && !Array.isArray(body) && !Object.hasOwn(body, "__proto__")) return body;
  throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { body: "Send a JSON object." });
});
