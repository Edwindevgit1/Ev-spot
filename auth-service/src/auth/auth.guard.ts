import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { AccountsService } from "../accounts/accounts.service";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { parseCookies } from "../utils/http-request";
import type { RequestWithUser } from "../utils/types/request-with-user.type";
import { sessionCookieNames } from "./session-cookies";
import { resolveSessionKey } from "./session-key";
import { TokenService } from "./token.service";

/** Needs a signed-in account that is not blocked. Puts { userId, role } on request.user. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokenService: TokenService,
    /** The account as it is right now, on every request, so a block takes effect at once. */
    private readonly accountsService: AccountsService,
  ) {}

  /** Reads the access cookie of the session this request is for, and verifies it and the account. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const cookies = parseCookies(request.headers.cookie);
    const key = resolveSessionKey(request, cookies);
    const token = key ? cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this.tokenService.verifyAccessToken(token) : null;
    const account = payload ? await this.accountsService.findById(payload.userId) : null;
    if (!payload || !account) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (account.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, HttpStatus.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    // The role comes from the account, not the token, so a demoted admin loses admin access at once.
    request.user = { userId: payload.userId, role: account.role ?? payload.role };
    return true;
  }
}
