import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { ADMIN_MESSAGES } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { AdminWalletService } from "./admin-wallet.service";
import { AccountMoneyDto, LedgerDto } from "./dto/ledger.dto";
import { LedgerQueryDto } from "./dto/ledger-query.dto";

/** Read-only views of the money, for the admin. */
@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard, ImportGateGuard)
@Controller("admin")
export class AdminMoneyController {
  constructor(private readonly adminWalletService: AdminWalletService) {}

  /** Every payment on the platform, newest first. */
  @ApiQuery({ type: LedgerQueryDto })
  @ApiResult(HttpStatus.OK, LedgerDto)
  @Get("payments/ledger")
  async ledger(@QueryFields() query: LedgerQueryDto) {
    return success(ADMIN_MESSAGES.LEDGER_FETCHED, await this.adminWalletService.ledger(query));
  }

  /** One account's balance, totals and latest transactions. */
  @ApiParam({ name: "id", type: String })
  @ApiResult(HttpStatus.OK, AccountMoneyDto)
  @Get("users/:id/transactions")
  async transactions(@Param("id") id: string) {
    return success(ADMIN_MESSAGES.ACTIVITY_FETCHED, await this.adminWalletService.transactions(id));
  }
}
