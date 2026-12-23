import { sessionCookieNames } from "@/constants/cookies";
import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ITokenService } from "@/interfaces/service/auth/ITokenService";
import type { IUserServiceClient } from "@/interfaces/service/user/IUserServiceClient";
import { resolveSessionKey } from "@/utils/sessionRole";

export class AuthMiddleware {
  constructor(
    private _tokenService: ITokenService,
    /** The user service owns accounts: asked on every request, so a block applies at once. */
    private _users: IUserServiceClient,
  ) {}

  /** Reads the access cookie of the session this request is for, verifies it and the account, and puts { userId, role } on req.user. */
  async authenticate(req: IHttpRequest): Promise<void> {
    const key = resolveSessionKey(req);
    const token = key ? req.cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this._tokenService.verifyAccessToken(token) : null;
    const standing = payload ? await this._users.standing(payload.userId) : null;
    if (!payload || !standing) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (standing.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    req.user = payload;
  }
}
