import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { CAR_MESSAGES } from "../constants/messages";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toCarDto } from "./car.mapper";
import { CarsService } from "./cars.service";
import { OneCarDto } from "./dto/car.dto";

/** For the station and booking services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/users/:id/cars")
export class InternalCarsController {
  constructor(private readonly carsService: CarsService) {}

  /** One car, only if it is this driver's. */
  @ApiResult(HttpStatus.OK, OneCarDto)
  @Get(":carId")
  async get(@Param("id") id: string, @Param("carId") carId: string) {
    return success<OneCarDto>(CAR_MESSAGES.FETCHED, { car: toCarDto(await this.carsService.get(id, carId)) });
  }
}
