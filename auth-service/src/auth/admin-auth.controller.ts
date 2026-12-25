import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { toAccountDto } from "../accounts/account.mapper";
import { ADMIN_LOGINS } from "../constants/limits";
import { AUTH_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { CurrentUser } from "./current-user.decorator";
import { LoginDto } from "./dto/login.dto";
import { SignedInDto } from "./dto/responses.dto";
import { metaOf, SessionResponseService } from "./session-response.service";
import type { JwtPayload } from "./types/jwt-payload.type";

@ApiTags("Admin")
@Controller("auth/admin")
export class AdminAuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionResponseService: SessionResponseService,
  ) {}

  /** Admin portal sign-in. Only accounts with the admin role get a session. */
  @ApiResult(HttpStatus.OK, SignedInDto)
  @RateLimit(ADMIN_LOGINS)
  @HttpCode(HttpStatus.OK)
  @Post("login")
  async login(@Body() data: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.sessionResponseService.signedIn(response, AUTH_MESSAGES.LOGIN_SUCCESS, await this.authService.adminLogin(data, metaOf(request)));
  }

  /** Server-side proof that the session is an admin. Re-reads the account, so a demoted admin loses access at once. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK, SignedInDto)
  @Roles("admin")
  @UseGuards(AuthGuard, RolesGuard)
  @Get("me")
  async me(@CurrentUser() me: JwtPayload) {
    return success<SignedInDto>(AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toAccountDto(await this.authService.getAdminMe(me.userId)) });
  }
}
