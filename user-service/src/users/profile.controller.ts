import { Body, Controller, Get, HttpStatus, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { PROFILE_CHANGES } from "../constants/limits";
import { USER_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { OwnProfileDto } from "./dto/account.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { ProfileService } from "./profile.service";
import { toProfileDto } from "./user.mapper";

/** The signed-in person's own account. */
@ApiCookieAuth()
@ApiTags("Profile")
@UseGuards(AuthGuard)
@Controller("user/profile")
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @ApiResult(HttpStatus.OK, OwnProfileDto)
  @Get()
  async get(@CurrentUser() me: JwtPayload) {
    const { user, hasPassword } = await this.profileService.getProfile(me.userId);
    return success<OwnProfileDto>(USER_MESSAGES.PROFILE_FETCHED, { user: toProfileDto(user, hasPassword) });
  }

  /** Name and phone. Owners cannot remove their phone number. */
  @ApiResult(HttpStatus.OK, OwnProfileDto)
  @RateLimit(PROFILE_CHANGES)
  @Patch()
  async update(@CurrentUser() me: JwtPayload, @Body() data: UpdateProfileDto) {
    const { user, hasPassword } = await this.profileService.updateProfile(me.userId, data);
    return success<OwnProfileDto>(USER_MESSAGES.PROFILE_UPDATED, { user: toProfileDto(user, hasPassword) });
  }
}
