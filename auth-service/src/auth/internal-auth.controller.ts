import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from "@nestjs/common";
import { ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ERROR_CODES } from "../constants/error-codes";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AppError } from "../utils/app-error";
import { AuthService } from "./auth.service";
import { CredentialsDto } from "./dto/responses.dto";
import { RevokeSessionsDto } from "./dto/revoke-sessions.dto";
import { ServiceKeyGuard } from "./service-key.guard";

/** Calls from the other EV Spot services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal")
export class InternalAuthController {
  constructor(private readonly authService: AuthService) {}

  /** The user service calls this when an admin blocks an account or removes admin rights. */
  @ApiResult(HttpStatus.OK)
  @HttpCode(HttpStatus.OK)
  @Post("sessions/revoke")
  async revokeSessions(@Body() { userId }: RevokeSessionsDto) {
    await this.authService.revokeSessions(userId);
    return success("Sessions ended.");
  }

  /** Whether an account has a password and a verified email. For the user service (profiles, making an admin). */
  @ApiResult(HttpStatus.OK, CredentialsDto)
  @Get("credentials/:id")
  async credentials(@Param("id") id: string) {
    const found = await this.authService.credentials(id);
    if (!found) throw new AppError("No credentials for this account.", HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return success<CredentialsDto>("Credentials fetched.", found);
  }
}
