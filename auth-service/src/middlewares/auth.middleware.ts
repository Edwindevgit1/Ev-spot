import { sessionCookieNames } from "@/constants/cookies";
import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ITokenService } from "@/interfaces/service/auth/ITokenService";
import type { Role } from "@/models/user/user.model";
import { resolveSessionKey } from "@/utils/sessionRole";

export class AuthMiddleware {
  constructor(
    private _tokenService: ITokenService,
    /** The account as it is right now (null when it no longer exists). Checked on every request, so a block takes effect at once. */
    private _findAccount: (userId: string) => Promise<{ blocked?: boolean; role?: Role } | null>,
  ) {}

  /** Reads the access cookie of the session this request is for, verifies it and the account, and puts { userId, role } on req.user. */
  async authenticate(req: IHttpRequest): Promise<void> {
    const key = resolveSessionKey(req);
    const token = key ? req.cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this._tokenService.verifyAccessToken(token) : null;
    const account = payload ? await this._findAccount(payload.userId) : null;
    if (!payload || !account) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (account.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    // The role comes from the account, not the token, so a demoted admin loses admin access at once.
    req.user = { userId: payload.userId, role: account.role ?? payload.role };
  }

  /** Use after authenticate. 403 when the signed-in account has the wrong role. */
  authorize(req: IHttpRequest, role: Role): void {
    if (req.user?.role !== role) throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }
}
