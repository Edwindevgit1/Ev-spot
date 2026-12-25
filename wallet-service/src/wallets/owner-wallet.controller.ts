import { Body, Controller, Get, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { TOP_UP_LIMIT } from "../constants/limits";
import { WALLET_MESSAGES } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { ImportGateService } from "../legacy-import/import-gate.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { TopUpDto } from "./dto/top-up.dto";
import { BalanceDto, WalletDto } from "./dto/wallet.dto";
import { toWalletDto } from "./wallet.mapper";
import { WalletService } from "./wallet.service";

/** A station owner's own wallet: their earnings, and what pays for their plan. */
@ApiCookieAuth()
@ApiTags("Wallet")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/wallet")
export class OwnerWalletController {
  constructor(
    private readonly walletService: WalletService,
    private readonly importGateService: ImportGateService,
  ) {}

  /** The balance, the totals and the latest history. */
  @ApiResult(HttpStatus.OK, WalletDto)
  @UseGuards(ImportGateGuard)
  @Get()
  async get(@CurrentUser() user: JwtPayload) {
    return success(WALLET_MESSAGES.FETCHED, toWalletDto(await this.walletService.get(user.userId), this.walletService.topUpEnabled));
  }

  /** Adds test money, with no payment behind it. Refused unless payments are simulated. */
  @ApiResult(HttpStatus.OK, BalanceDto)
  @RateLimit(TOP_UP_LIMIT)
  @Post("topup")
  async topUp(@CurrentUser() user: JwtPayload, @Body() { amountRupees }: TopUpDto) {
    await this.importGateService.assertReady();
    const wallet = await this.walletService.topUp(user.userId, amountRupees);
    return success<BalanceDto>(WALLET_MESSAGES.TOPPED_UP, { balancePaise: wallet.balancePaise });
  }
}
