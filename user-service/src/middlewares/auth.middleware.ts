import { sessionCookieNames } from "@/constants/cookies";
import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { ITokenService } from "@/interfaces/service/auth/ITokenService";
import type { Role } from "@/models/user/user.model";
import { resolveSessionKey } from "@/utils/sessionRole";

const denied = () => new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);

export class AuthMiddleware {
  constructor(
    private _tokenService: ITokenService,
    /** This service owns the accounts, so it reads them itself: a block or a role change applies at once. */
    private _users: IUserRepository,
  ) {}

  /** Reads the access cookie of the session this request is for, verifies it and the account, and puts { userId, role } on req.user. */
  async authenticate(req: IHttpRequest): Promise<void> {
    const key = resolveSessionKey(req);
    const token = key ? req.cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this._tokenService.verifyAccessToken(token) : null;
    const account = payload ? await this._users.findById(payload.userId) : null;
    if (!payload || !account) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (account.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    // The role comes from the account, not the token, so a demoted admin loses admin access at once.
    req.user = { userId: payload.userId, role: account.role };
  }

  /** Use after authenticate. 403 when the signed-in account has the wrong role. */
  authorize(req: IHttpRequest, role: Role): void {
    if (req.user?.role !== role) throw denied();
  }

  /** Use after authorize("admin"). 403 unless the account is a super admin right now. */
  async authorizeSuperAdmin(req: IHttpRequest): Promise<void> {
    const account = req.user ? await this._users.findById(req.user.userId) : null;
    if (!account || account.role !== "admin" || !account.superAdmin) throw denied();
  }
}
