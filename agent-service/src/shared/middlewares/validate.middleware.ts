import type { NextFunction, Request, Response } from "express";
import { type ZodType, ZodError } from "zod";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

/**
 * Validates { body, query, params } against a Zod schema, as the EV Spot server does. On success the parsed body replaces
 * req.body and the parsed query and params are kept on res.locals.validated (Express 5 makes req.query read-only).
 */
export const validateRequest = (schema: ZodType) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = (await schema.parseAsync({ body: req.body, query: req.query, params: req.params })) as { body?: unknown; query?: unknown; params?: unknown };
    if (parsed.body !== undefined) req.body = parsed.body;
    res.locals.validated = parsed;
    next();
  } catch (error) {
    if (error instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of error.issues) fields[String(issue.path.slice(1).join(".") || issue.path[0] || "request")] ??= issue.message;
      return next(new AppError("Please check the request.", StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, fields));
    }
    next(error);
  }
};
