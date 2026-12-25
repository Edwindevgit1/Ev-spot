import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { FORGOTTEN_PASSWORDS, PASSWORD_CHANGES, PASSWORD_RESETS, PASSWORD_SETS, RESET_CODE_CHECKS, SET_PASSWORD_CODES } from "../constants/limits";
import { AUTH_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { CurrentUser } from "./current-user.decorator";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { EmailDto } from "./dto/email.dto";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { ResetTokenDto } from "./dto/responses.dto";
import { SetPasswordDto } from "./dto/set-password.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import type { JwtPayload } from "./types/jwt-payload.type";

/** A forgotten password in three steps, and a signed-in person's own password. */
@ApiTags("Auth: passwords")
@Controller("auth")
export class PasswordController {
  constructor(private readonly authService: AuthService) {}

  /** Password reset, step 1: request a code. The answer is the same whether or not the account exists. */
  @ApiResult(HttpStatus.OK)
  @RateLimit(FORGOTTEN_PASSWORDS)
  @HttpCode(HttpStatus.OK)
  @Post("forgot-password")
  async forgot(@Body() data: EmailDto) {
    await this.authService.requestPasswordReset(data);
    return success(AUTH_MESSAGES.PASSWORD_RESET_CODE_SENT);
  }

  /** Password reset, step 2: check the code. Returns a one-time token. */
  @ApiResult(HttpStatus.OK, ResetTokenDto)
  @RateLimit(RESET_CODE_CHECKS)
  @HttpCode(HttpStatus.OK)
  @Post("verify-reset-code")
  async verifyResetCode(@Body() data: VerifyEmailDto) {
    return success<ResetTokenDto>(AUTH_MESSAGES.RESET_CODE_VERIFIED, await this.authService.verifyResetCode(data));
  }

  /** Password reset, step 3: save the new password. Ends every session. */
  @ApiResult(HttpStatus.OK)
  @RateLimit(PASSWORD_RESETS)
  @HttpCode(HttpStatus.OK)
  @Post("reset-password")
  async reset(@Body() data: ResetPasswordDto) {
    await this.authService.resetPassword(data);
    return success(AUTH_MESSAGES.PASSWORD_RESET_SUCCESS);
  }

  /** Signed in: email a code. For a first password (Google accounts) and a forgotten current one. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK)
  @RateLimit(SET_PASSWORD_CODES)
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post("set-password/code")
  async requestSet(@CurrentUser() me: JwtPayload) {
    await this.authService.requestSetPassword(me.userId);
    return success(AUTH_MESSAGES.SET_PASSWORD_CODE_SENT);
  }

  /** Signed in: the emailed code, and the new password. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK)
  @RateLimit(PASSWORD_SETS)
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post("set-password")
  async set(@CurrentUser() me: JwtPayload, @Body() data: SetPasswordDto) {
    await this.authService.setPassword(me.userId, data);
    return success(AUTH_MESSAGES.PASSWORD_SET);
  }

  /** Signed in: the current password, and the new one. */
  @ApiCookieAuth()
  @ApiResult(HttpStatus.OK)
  @RateLimit(PASSWORD_CHANGES)
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post("change-password")
  async change(@CurrentUser() me: JwtPayload, @Body() data: ChangePasswordDto) {
    await this.authService.changePassword(me.userId, data);
    return success(AUTH_MESSAGES.PASSWORD_CHANGED);
  }
}
