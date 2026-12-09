import type { NextFunction, Request, Response } from "express";
import { sessionCookieNames } from "../constants/cookies.js";
import { AUTH_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";
import { resolveSessionKey } from "../utils/sessionRole.js";
import type { ITokenService } from "../../modules/auth/interfaces/service/auth/ITokenService.js";
import type { Role } from "../../modules/auth/models/user/user.model.js";

export class AuthMiddleware {
  constructor(
    private _tokenService: ITokenService,
    /** The account as it is right now (null when it no longer exists). Checked on every request, so a block takes effect at once. */
    private _findAccount: (userId: string) => Promise<{ blocked?: boolean; role?: Role; superAdmin?: boolean } | null>,
  ) {}

  /** Reads the httpOnly access cookie of the session this request is for, verifies it and the account, and puts { userId, role } on req.user. */
  authenticate = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = resolveSessionKey(req);
      const token = key ? (req.cookies?.[sessionCookieNames(key).access] as string | undefined) : undefined;
      const payload = token ? this._tokenService.verifyAccessToken(token) : null;
      if (!payload) {
        return next(new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED));
      }
      const account = await this._findAccount(payload.userId);
      if (!account) {
        return next(new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED));
      }
      if (account.blocked) {
        return next(new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED));
      }
      // The role comes from the account, not the token, so a demoted admin loses admin access at once.
      req.user = { userId: payload.userId, role: account.role ?? payload.role };
      next();
    } catch (error) {
      next(error);
    }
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

  /** Use after authorize("admin"). 403 unless the account is a super admin right now, read from the database. */
  authorizeSuperAdmin = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const account = req.user ? await this._findAccount(req.user.userId) : null;
      if (!account || account.role !== "admin" || !account.superAdmin) {
        return next(new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN));
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
