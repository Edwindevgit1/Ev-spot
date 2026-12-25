import { Body, Controller, Get, HttpStatus, Param, Post, Query, Res, UseGuards } from "@nestjs/common";
import { ApiQuery, ApiSecurity, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { USER_MESSAGES } from "../constants/messages";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AccountsService } from "./accounts.service";
import { AccountOverviewDto, AccountsDto, CreatedAccountDto, OneAccountDto } from "./dto/account.dto";
import { CreateAccountDto } from "./dto/create-account.dto";
import { toAccountDto } from "./user.mapper";

/** For the other EV Spot services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/users")
export class InternalUsersController {
  constructor(private readonly accountsService: AccountsService) {}

  /** ?ids=a,b,c: several accounts at once, for a list that shows who each row belongs to. ?role=owner: every station owner. */
  @ApiQuery({ name: "ids", required: false, description: "1 to 100 account ids, with commas" })
  @ApiQuery({ name: "role", required: false, enum: ["owner"] })
  @ApiResult(HttpStatus.OK, AccountsDto)
  @Get()
  async getMany(@Query("ids") ids = "", @Query("role") role?: string) {
    const users = role === "owner" ? await this.accountsService.listOwners() : await this.accountsService.getMany(ids.split(",").filter(Boolean));
    return success<AccountsDto>(USER_MESSAGES.ACCOUNTS_FETCHED, { accounts: users.map(toAccountDto) });
  }

  /** The auth service creates an account here when its emailed code is entered. 200 with the existing one for an email that has one. */
  @ApiResult(HttpStatus.CREATED, CreatedAccountDto)
  @Post()
  async create(@Body() data: CreateAccountDto, @Res({ passthrough: true }) response: Response) {
    const { user, created } = await this.accountsService.create(data);
    if (!created) response.status(HttpStatus.OK);
    return success<CreatedAccountDto>(USER_MESSAGES.ACCOUNT_CREATED, { account: toAccountDto(user), created });
  }

  /** The account figures the admin dashboard shows. */
  @ApiQuery({ name: "since", required: false, description: "From when a driver is new (ISO time). Without one: now" })
  @ApiResult(HttpStatus.OK, AccountOverviewDto)
  @Get("overview")
  async overview(@Query("since") from = "") {
    const since = new Date(from);
    const { drivers, owners, newDrivers, recent } = await this.accountsService.overview(Number.isNaN(since.getTime()) ? new Date() : since);
    return success<AccountOverviewDto>(USER_MESSAGES.ACCOUNTS_FETCHED, { drivers, owners, newDrivers, recent: recent.map(toAccountDto) });
  }

  /** One account, for every sign-in and every signed-in request. */
  @ApiResult(HttpStatus.OK, OneAccountDto)
  @Get(":id")
  async get(@Param("id") id: string) {
    return success<OneAccountDto>(USER_MESSAGES.ACCOUNT_FETCHED, { account: toAccountDto(await this.accountsService.get(id)) });
  }
}
