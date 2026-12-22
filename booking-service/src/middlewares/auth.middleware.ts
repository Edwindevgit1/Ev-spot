import { sessionCookieNames } from "@/shared/constants/cookies";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { AUTH_MESSAGES } from "@/shared/constants/messages";
import type { Role } from "@/shared/constants/roles";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ITokenService } from "@/interfaces/service/auth/ITokenService";
import type { IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";
import { resolveSessionKey } from "@/utils/sessionRole";

export class AuthMiddleware {
  constructor(
    private _tokenService: ITokenService,
    /** The user service owns accounts: asked on every request, so a block or a role change applies at once. */
    private _users: IUserServiceClient,
  ) {}

  /** Reads the access cookie of the session this request is for, verifies it and the account, and puts { userId, role } on req.user. */
  async authenticate(req: IHttpRequest): Promise<void> {
    const key = resolveSessionKey(req);
    const token = key ? req.cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this._tokenService.verifyAccessToken(token) : null;
    const account = payload ? await this._users.account(payload.userId) : null;
    if (!payload || !account) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (account.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    // The role comes from the account, not the token, so a demoted admin loses admin access at once.
    req.user = { userId: payload.userId, role: account.role };
  }

  /** Use after authenticate. 403 when the signed-in account has the wrong role. */
  authorize(req: IHttpRequest, role: Role): void {
    if (req.user?.role !== role) throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }
}
