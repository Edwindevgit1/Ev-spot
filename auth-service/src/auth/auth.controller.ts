import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { toAccountDto } from "../accounts/account.mapper";
import { ERROR_CODES } from "../constants/error-codes";
import { CODE_RESENDS, EMAIL_VERIFICATIONS, LOGINS, SIGN_UPS } from "../constants/limits";
import { AUTH_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AppError } from "../utils/app-error";
import { parseCookies } from "../utils/http-request";
import { AuthCookiesService } from "./auth-cookies.service";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { CurrentUser } from "./current-user.decorator";
import { EmailDto } from "./dto/email.dto";
import { LoginDto } from "./dto/login.dto";
import { SignedInDto, SignedUpDto } from "./dto/responses.dto";
import { SignUpDto } from "./dto/sign-up.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import { sessionCookieNames } from "./session-cookies";
import { resolveSessionKey } from "./session-key";
import { metaOf, SessionResponseService } from "./session-response.service";
import type { JwtPayload } from "./types/jwt-payload.type";

/** Sign-up, and the sessions of drivers and station owners. */
@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authCookiesService: AuthCookiesService,
    private readonly sessionResponseService: SessionResponseService,
  ) {}

  /** Stores the sign-up and emails a code. No cookies: there is no account until the code is entered. */
  @ApiResult(HttpStatus.CREATED, SignedUpDto)
  @RateLimit(SIGN_UPS)
  @Post("signup")
  async signUp(@Body() data: SignUpDto) {
    return success<SignedUpDto>(AUTH_MESSAGES.REGISTER_SUCCESS, await this.authService.register(data));
  }

  /** The six-digit code from the sign-up email. The right one creates the account. */
  @ApiResult(HttpStatus.OK)
  @RateLimit(EMAIL_VERIFICATIONS)
  @HttpCode(HttpStatus.OK)
  @Post("verify-email")
  async verifyEmail(@Body() data: VerifyEmailDto) {
    await this.authService.verifyEmail(data);
    return success(AUTH_MESSAGES.EMAIL_VERIFIED);
  }

  /** At most one every 30 seconds. Says nothing about unknown emails. */
  @ApiResult(HttpStatus.OK)
  @RateLimit(CODE_RESENDS)
  @HttpCode(HttpStatus.OK)
  @Post("resend-code")
  async resendCode(@Body() data: EmailDto) {
    await this.authService.resendVerificationCode(data);
    return success(AUTH_MESSAGES.CODE_SENT);
  }

  /** Sets the session cookies. Admins have their own sign-in. */
  @ApiResult(HttpStatus.OK, SignedInDto)
  @RateLimit(LOGINS)
  @HttpCode(HttpStatus.OK)
  @Post("login")
  async login(@Body() data: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.sessionResponseService.signedIn(response, AUTH_MESSAGES.LOGIN_SUCCESS, await this.authService.login(data, metaOf(request)));
  }

  /** Replaces the refresh token. An old one used again ends every session of that account. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK, SignedInDto)
  @HttpCode(HttpStatus.OK)
  @Post("refresh")
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { key, token } = this.refreshTokenOf(request);
    try {
      if (!token) throw new AppError(AUTH_MESSAGES.REFRESH_FAILED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
      return this.sessionResponseService.signedIn(response, AUTH_MESSAGES.TOKEN_REFRESHED, await this.authService.refreshToken(token, metaOf(request)));
    } catch (e) {
      // A refresh that fails leaves no usable cookies behind.
      if (key && e instanceof AppError && e.statusCode === HttpStatus.UNAUTHORIZED) this.authCookiesService.clear(response, key);
      throw e;
    }
  }

  /** Only this session ends. Each driver, owner and the admin in one browser stay independent. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK)
  @HttpCode(HttpStatus.OK)
  @Post("logout")
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { key, token } = this.refreshTokenOf(request);
    if (key) {
      await this.authService.logout(token);
      this.authCookiesService.clear(response, key);
    }
    return success(AUTH_MESSAGES.LOGOUT_SUCCESS);
  }

  /** The signed-in account. The agent service verifies drivers with this. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK, SignedInDto)
  @UseGuards(AuthGuard)
  @Get("me")
  async me(@CurrentUser() me: JwtPayload) {
    return success<SignedInDto>(AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toAccountDto(await this.authService.getMe(me.userId)) });
  }

  private refreshTokenOf(request: Request): { key: string | null; token?: string } {
    const cookies = parseCookies(request.headers.cookie);
    const key = resolveSessionKey(request, cookies);
    return { key, token: key ? cookies[sessionCookieNames(key).refresh] : undefined };
  }
}
