import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { ADMIN_MESSAGES } from "../constants/messages";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { AccountsService } from "../users/accounts.service";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toCarDto } from "./car.mapper";
import { CarsService } from "./cars.service";
import { CarsDto } from "./dto/car.dto";

@ApiCookieAuth()
@ApiTags("Admin: users")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/users/:id/cars")
export class AdminCarsController {
  constructor(
    private readonly carsService: CarsService,
    private readonly accountsService: AccountsService,
  ) {}

  /** One driver's cars, read only. */
  @ApiResult(HttpStatus.OK, CarsDto)
  @Get()
  async list(@Param("id") id: string) {
    // 404 for an account that does not exist, rather than an empty list.
    await this.accountsService.get(id);
    return success<CarsDto>(ADMIN_MESSAGES.ACTIVITY_FETCHED, { cars: (await this.carsService.list(id)).map(toCarDto) });
  }
}
