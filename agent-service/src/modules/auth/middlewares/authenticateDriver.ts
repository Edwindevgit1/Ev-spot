import type { RequestHandler } from "express";
import { SESSION_ROLE_HEADER } from "../../../shared/constants/session.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import type { IDriverAuthService } from "../interfaces/IDriverAuthService.js";
import { extractCredentials } from "../session/extractCredentials.js";

/**
 * Puts the verified driver on req.driver, or fails with 401/403/503. Every driver route uses it.
 * Nothing after it may read a user id from anywhere else.
 */
export const authenticateDriver = (auth: IDriverAuthService): RequestHandler =>
  catchAsync(async (req, _res, next) => {
    const credentials = extractCredentials(req.get(SESSION_ROLE_HEADER), req.cookies as Record<string, unknown> | undefined);
    req.driver = await auth.verify(credentials, req.requestId);
    next();
  });
