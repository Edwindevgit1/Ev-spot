import { Body, Controller, Delete, Get, HttpStatus, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { CAR_ADDS, CAR_REMOVALS, CAR_UPDATES } from "../constants/limits";
import { CAR_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toCarDto } from "./car.mapper";
import { CarsService } from "./cars.service";
import { CreateCarDto, UpdateCarDto } from "./dto/car-input.dto";
import { CarsDto, OneCarDto } from "./dto/car.dto";

/** The signed-in driver's cars. Station owners and admins do not have cars. */
@ApiCookieAuth()
@ApiTags("Cars")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("cars")
export class CarsController {
  constructor(private readonly carsService: CarsService) {}

  /** Oldest first. */
  @ApiResult(HttpStatus.OK, CarsDto)
  @Get()
  async list(@CurrentUser() me: JwtPayload) {
    return success<CarsDto>(CAR_MESSAGES.FETCHED, { cars: (await this.carsService.list(me.userId)).map(toCarDto) });
  }

  /** At most ten. */
  @ApiResult(HttpStatus.CREATED, OneCarDto)
  @RateLimit(CAR_ADDS)
  @Post()
  async add(@CurrentUser() me: JwtPayload, @Body() data: CreateCarDto) {
    return success<OneCarDto>(CAR_MESSAGES.ADDED, { car: toCarDto(await this.carsService.add(me.userId, data)) });
  }

  @ApiResult(HttpStatus.OK, OneCarDto)
  @RateLimit(CAR_UPDATES)
  @Patch(":id")
  async update(@CurrentUser() me: JwtPayload, @Param("id") id: string, @Body() data: UpdateCarDto) {
    return success<OneCarDto>(CAR_MESSAGES.UPDATED, { car: toCarDto(await this.carsService.update(me.userId, id, data)) });
  }

  @ApiResult(HttpStatus.OK)
  @RateLimit(CAR_REMOVALS)
  @Delete(":id")
  async remove(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    await this.carsService.remove(me.userId, id);
    return success(CAR_MESSAGES.DELETED, null);
  }
}
