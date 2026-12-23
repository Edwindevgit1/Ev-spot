import type { NextResponse } from "next/server";
import { ADMIN_MESSAGES, CAR_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICarInputDTO, ICarListResponseDTO, ICarResponseWrapperDTO } from "@/dtos/car.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAccountService } from "@/interfaces/service/user/IAccountService";
import { toCarDTO } from "@/mappers/car.mapper";
import type { CarService } from "@/services/car/car.service";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** HTTP only. The driver's routes act on the signed-in driver's cars; the others name the driver. */
export class CarController {
  constructor(
    private _cars: CarService,
    private _accounts: IAccountService,
  ) {}

  list = async (req: IHttpRequest): Promise<NextResponse> => {
    const cars = await this._cars.list(req.user!.userId);
    return ResponseHelper.success<ICarListResponseDTO>(StatusCode.OK, CAR_MESSAGES.FETCHED, { cars: cars.map(toCarDTO) });
  };

  add = async (req: IHttpRequest): Promise<NextResponse> => {
    const car = await this._cars.add(req.user!.userId, req.body as ICarInputDTO);
    return ResponseHelper.success<ICarResponseWrapperDTO>(StatusCode.CREATED, CAR_MESSAGES.ADDED, { car: toCarDTO(car) });
  };

  update = async (req: IHttpRequest): Promise<NextResponse> => {
    const car = await this._cars.update(req.user!.userId, req.params.id!, req.body as Partial<ICarInputDTO>);
    return ResponseHelper.success<ICarResponseWrapperDTO>(StatusCode.OK, CAR_MESSAGES.UPDATED, { car: toCarDTO(car) });
  };

  remove = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._cars.remove(req.user!.userId, req.params.id!);
    return ResponseHelper.success<null>(StatusCode.OK, CAR_MESSAGES.DELETED, null);
  };

  /** For an admin: one driver's cars, read only. */
  listOf = async (req: IHttpRequest): Promise<NextResponse> => {
    // 404 for an account that does not exist, rather than an empty list.
    await this._accounts.get(req.params.id!);
    const cars = await this._cars.list(req.params.id!);
    return ResponseHelper.success<ICarListResponseDTO>(StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, { cars: cars.map(toCarDTO) });
  };

  /** For another service: one car, only if it is this driver's. */
  getOf = async (req: IHttpRequest): Promise<NextResponse> =>
    ResponseHelper.success<ICarResponseWrapperDTO>(StatusCode.OK, CAR_MESSAGES.FETCHED, { car: toCarDTO(await this._cars.get(req.params.id!, req.params.carId!)) });
}
