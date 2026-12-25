import { Controller, Get, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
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
import { UserDto, UsersDto } from "./dto/account.dto";
import { toAccountDto } from "./user.mapper";

/** Every account, for admins. Blocking here is for drivers and owners: admin accounts have their own addresses. */
@ApiCookieAuth()
@ApiTags("Admin: users")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/users")
export class AdminUsersController {
  constructor(private readonly adminAccountsService: AdminAccountsService) {}

  /** Every account, newest first. */
  @ApiResult(HttpStatus.OK, UsersDto)
  @Get()
  async list() {
    return success<UsersDto>(ADMIN_MESSAGES.USERS_FETCHED, { users: (await this.adminAccountsService.listUsers()).map(toAccountDto) });
  }

  @ApiResult(HttpStatus.OK, UserDto)
  @Get(":id")
  async get(@Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.USER_FETCHED, { user: toAccountDto(await this.adminAccountsService.getUser(id)) });
  }

  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("users-block"))
  @Patch(":id/block")
  async block(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.USER_BLOCKED, { user: toAccountDto(await this.adminAccountsService.blockUser(me.userId, id)) });
  }

  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("users-unblock"))
  @Patch(":id/unblock")
  async unblock(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.USER_UNBLOCKED, { user: toAccountDto(await this.adminAccountsService.unblockUser(me.userId, id)) });
  }

  /** Super admins only. Turns a driver into an admin. */
  @ApiResult(HttpStatus.OK, UserDto)
  @RateLimit(adminAction("users-make-admin"))
  @SuperAdmin()
  @Patch(":id/make-admin")
  async makeAdmin(@Param("id") id: string) {
    return success<UserDto>(ADMIN_MESSAGES.ADMIN_MADE, { user: toAccountDto(await this.adminAccountsService.makeAdmin(id)) });
  }
}
