import type { Request, Response } from "express";
import { AVAILABILITY_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IAvailabilityResponseDTO } from "../dtos/availability.dto.js";
import type { ChargerAvailabilityService } from "../services/chargerAvailability.service.js";
import { parseAvailabilityQuery } from "../validations/availability.validations.js";

/** HTTP only. Behind authenticate and authorize("user"). */
export class ChargerAvailabilityController {
  constructor(private _availability: ChargerAvailabilityService) {}

  get = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { ids, carId } = parseAvailabilityQuery(req.query);
    const data = await this._availability.forStations(req.user!.userId, ids, carId);
    ResponseHelper.success<IAvailabilityResponseDTO>(res, StatusCode.OK, AVAILABILITY_MESSAGES.FETCHED, data);
  });
}
