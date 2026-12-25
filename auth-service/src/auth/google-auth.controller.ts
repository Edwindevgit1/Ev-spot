import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { GOOGLE_LOGINS, GOOGLE_SIGN_UPS } from "../constants/limits";
import { AUTH_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AuthService } from "./auth.service";
import { GoogleLoginDto, GoogleSignUpDto } from "./dto/google.dto";
import { SignedInDto, SignedUpDto } from "./dto/responses.dto";
import { metaOf, SessionResponseService } from "./session-response.service";

/** With an access token from the Google button. */
@ApiTags("Auth: Google")
@Controller("auth/google")
export class GoogleAuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionResponseService: SessionResponseService,
  ) {}

  /** For an account that exists. Links Google to an existing account with the same email. */
  @ApiResult(HttpStatus.OK, SignedInDto)
  @RateLimit(GOOGLE_LOGINS)
  @HttpCode(HttpStatus.OK)
  @Post()
  async login(@Body() data: GoogleLoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.sessionResponseService.signedIn(response, AUTH_MESSAGES.LOGIN_SUCCESS, await this.authService.googleLogin(data, metaOf(request)));
  }

  /** Stores a pending sign-up and emails a code, like email sign-up. */
  @ApiResult(HttpStatus.CREATED, SignedUpDto)
  @RateLimit(GOOGLE_SIGN_UPS)
  @Post("signup")
  async signUp(@Body() data: GoogleSignUpDto) {
    return success<SignedUpDto>(AUTH_MESSAGES.REGISTER_SUCCESS, await this.authService.googleSignUp(data));
  }
}
