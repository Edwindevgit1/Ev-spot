import { Controller, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { adminAction } from "../constants/limits";
import { ADMIN_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { SuperAdmin } from "../roles/super-admin.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AdminAccountsService } from "./admin-accounts.service";
import { UserDto } from "./dto/account.dto";
import { toAccountDto } from "./user.mapper";

/** The other admins, for super admins. */
@ApiCookieAuth()
@ApiTags("Admin: admins")
@SuperAdmin()
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/admins")
export class AdminAdminsController {
  constructor(private readonly adminAccountsService: AdminAccountsService) {}

  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("admins-block"))
  @Patch(":id/block")
  async block(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.ADMIN_BLOCKED, { user: toAccountDto(await this.adminAccountsService.blockAdmin(me.userId, id)) });
  }

  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("admins-unblock"))
  @Patch(":id/unblock")
  async unblock(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.ADMIN_UNBLOCKED, { user: toAccountDto(await this.adminAccountsService.unblockAdmin(me.userId, id)) });
  }

  /** Turns an admin back into a driver. */
  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("admins-remove"))
  @Patch(":id/remove")
  async remove(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.ADMIN_REMOVED, { user: toAccountDto(await this.adminAccountsService.removeAdmin(me.userId, id)) });
  }
}
