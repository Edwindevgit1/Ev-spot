import type { NextFunction, Request, Response } from "express";
import { type ZodTypeAny, ZodError } from "zod";
import { COMMON_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

/**
 * Validates { body, query, params } against a Zod schema. On success, req.body is replaced with the
 * parsed value, so trimming, lower-casing and defaults from the schema are applied.
 */
export const validateRequest = (schema: ZodTypeAny) => {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const parsed = (await schema.parseAsync({ body: req.body, query: req.query, params: req.params })) as { body?: unknown };
      if (parsed.body !== undefined) req.body = parsed.body;
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const fields: Record<string, string> = {};
        for (const issue of error.issues) {
          // path is ["body", "<field>", ...]. Keep the first message per field.
          const key = String(issue.path[1] ?? issue.path[0] ?? "form");
          fields[key] ??= issue.message;
        }
        return next(new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, fields));
      }
      next(error);
    }
  };
};
