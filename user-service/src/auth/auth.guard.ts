import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { UserRepository } from "../users/infrastructure/persistence/user.repository";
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
    /** This service owns the accounts, so it reads them itself: a block or a role change applies at once. */
    private readonly userRepository: UserRepository,
  ) {}

  /** Reads the access cookie of the session this request is for, and verifies it and the account. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const cookies = parseCookies(request.headers.cookie);
    const key = resolveSessionKey(request, cookies);
    const token = key ? cookies[sessionCookieNames(key).access] : undefined;
    const payload = token ? this.tokenService.verifyAccessToken(token) : null;
    const account = payload ? await this.userRepository.findById(payload.userId) : null;
    if (!payload || !account) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (account.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, HttpStatus.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
    // The role comes from the account, not the token, so a demoted admin loses admin access at once.
    request.user = { userId: payload.userId, role: account.role };
    return true;
  }
}
