import type { Request, Response } from "express";
import { CAR_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import { toPublicStationDTO } from "../../station/mappers/station.mapper.js";
import type { ICarInputDTO, ICarListResponseDTO, ICarResponseWrapperDTO, INearbyStationsResponseDTO } from "../dtos/car.dto.js";
import { toCarDTO } from "../mappers/car.mapper.js";
import type { ICarService } from "../interfaces/service/ICarService.js";

/** HTTP only. Every route sits behind authenticate, and each car is looked up under the signed-in driver. */
export class CarController {
  constructor(private _cars: ICarService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const cars = await this._cars.list(req.user!.userId);
    ResponseHelper.success<ICarListResponseDTO>(res, StatusCode.OK, CAR_MESSAGES.FETCHED, { cars: cars.map(toCarDTO) });
  });

  add = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const car = await this._cars.add(req.user!.userId, req.body as ICarInputDTO);
    ResponseHelper.success<ICarResponseWrapperDTO>(res, StatusCode.CREATED, CAR_MESSAGES.ADDED, { car: toCarDTO(car) });
  });

  update = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const car = await this._cars.update(req.user!.userId, String(req.params.id), req.body as Partial<ICarInputDTO>);
    ResponseHelper.success<ICarResponseWrapperDTO>(res, StatusCode.OK, CAR_MESSAGES.UPDATED, { car: toCarDTO(car) });
  });

  remove = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._cars.remove(req.user!.userId, String(req.params.id));
    ResponseHelper.success<null>(res, StatusCode.OK, CAR_MESSAGES.DELETED, null);
  });

  nearby = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { stations: found, limit, truncated } = await this._cars.nearbyStationsWithScope(req.user!.userId, String(req.params.id), Number(req.query.lat), Number(req.query.lng));
    ResponseHelper.success<INearbyStationsResponseDTO>(res, StatusCode.OK, CAR_MESSAGES.NEARBY_FETCHED, {
      limit,
      truncated,
      stations: found.map((f) => ({
        station: toPublicStationDTO(f.station),
        distanceKm: Math.round(f.distanceKm * 10) / 10,
        ...(f.connectorPowerKw !== undefined ? { connectorPowerKw: f.connectorPowerKw } : {}),
      })),
    });
  });
}
