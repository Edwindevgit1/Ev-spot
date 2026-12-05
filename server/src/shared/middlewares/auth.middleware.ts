import type { NextFunction, Request, Response } from "express";
import { sessionCookieNames } from "../constants/cookies.js";
import { AUTH_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";
import { resolveSessionRole } from "../utils/sessionRole.js";
import type { ITokenService } from "../../modules/auth/interfaces/service/auth/ITokenService.js";
import type { Role } from "../../modules/auth/models/user/user.model.js";

export class AuthMiddleware {
  constructor(private _tokenService: ITokenService) {}

  /** Reads the httpOnly access cookie of the role this request is for, verifies it, and puts { userId, role } on req.user. */
  authenticate = (req: Request, _res: Response, next: NextFunction): void => {
    const token = req.cookies?.[sessionCookieNames(resolveSessionRole(req)).access] as string | undefined;
    const payload = token ? this._tokenService.verifyAccessToken(token) : null;
    if (!payload) {
      return next(new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED));
    }
    req.user = payload;
    next();
  };

  /** Use after authenticate. 403 when the signed-in account has the wrong role. */
  authorize = (...allowedRoles: Role[]) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const role = req.user?.role;
      if (!role || !allowedRoles.includes(role)) {
        return next(new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN));
      }
      next();
    };
  };
}
