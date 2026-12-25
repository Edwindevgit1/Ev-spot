import { Controller, Get, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { adminAction } from "../constants/limits";
import { ADMIN_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AdminAccountsService } from "./admin-accounts.service";
import { OwnerDto, OwnersDto } from "./dto/account.dto";
import { toOwnerDto } from "./user.mapper";

/** Station owners, for admins. */
@ApiCookieAuth()
@ApiTags("Admin: owners")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/owners")
export class AdminOwnersController {
  constructor(private readonly adminAccountsService: AdminAccountsService) {}

  /** Those waiting for approval first. */
  @ApiResult(HttpStatus.OK, OwnersDto)
  @Get()
  async list() {
    return success<OwnersDto>(ADMIN_MESSAGES.OWNERS_FETCHED, { owners: (await this.adminAccountsService.listOwners()).map(toOwnerDto) });
  }

  @ApiResult(HttpStatus.OK, OwnerDto)
  @RateLimit(adminAction("owners-approve"))
  @Patch(":id/approve")
  async approve(@Param("id") id: string) {
    return success<OwnerDto>(ADMIN_MESSAGES.OWNER_APPROVED, { owner: toOwnerDto(await this.adminAccountsService.approveOwner(id)) });
  }

  @ApiResult(HttpStatus.OK, OwnerDto)
  @RateLimit(adminAction("owners-reject"))
  @Patch(":id/reject")
  async reject(@Param("id") id: string) {
    return success<OwnerDto>(ADMIN_MESSAGES.OWNER_REJECTED, { owner: toOwnerDto(await this.adminAccountsService.rejectOwner(id)) });
  }

  @ApiResult(HttpStatus.OK, OwnerDto)
  @RateLimit(adminAction("owners-block"))
  @Patch(":id/block")
  async block(@Param("id") id: string) {
    return success<OwnerDto>(ADMIN_MESSAGES.OWNER_BLOCKED, { owner: toOwnerDto(await this.adminAccountsService.blockOwner(id)) });
  }

  @ApiResult(HttpStatus.OK, OwnerDto)
  @RateLimit(adminAction("owners-unblock"))
  @Patch(":id/unblock")
  async unblock(@Param("id") id: string) {
    return success<OwnerDto>(ADMIN_MESSAGES.OWNER_UNBLOCKED, { owner: toOwnerDto(await this.adminAccountsService.unblockOwner(id)) });
  }
}
