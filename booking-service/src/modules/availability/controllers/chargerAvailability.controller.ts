import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { AVAILABILITY_MESSAGES } from "../../../shared/constants/messages";
import { StatusCode } from "../../../shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IAvailabilityResponseDTO } from "../dtos/availability.dto";
import type { ChargerAvailabilityService } from "../services/chargerAvailability.service";
import { queryObject } from "@/utils/queryObject";
import { parseAvailabilityQuery } from "../validations/availability.validations";

/** HTTP only. Behind authenticate and authorize("user"). */
export class ChargerAvailabilityController {
  constructor(private _availability: ChargerAvailabilityService) {}

  get = async (req: IHttpRequest) => {
    const { ids, carId } = parseAvailabilityQuery(queryObject(req.query));
    const data = await this._availability.forStations(req.user!.userId, ids, carId);
    return ResponseHelper.success<IAvailabilityResponseDTO>(StatusCode.OK, AVAILABILITY_MESSAGES.FETCHED, data);
  };
}
