import { ERROR_CODES } from "@/constants/errorCodes";
import { CHARGING_MESSAGES } from "@/constants/messages";
import { CHARGER_KEY_HEADER } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ChargerRepository } from "@/repositories/charger.repository";
import { hashChargerKey } from "@/services/charger/chargerKeys";

/** Guards /charger/*: a report counts only from a registered charger, and the key says which one it is. */
export class ChargerMiddleware {
  constructor(private _chargers: ChargerRepository) {}

  async authenticate(req: IHttpRequest): Promise<void> {
    const key = req.headers.get(CHARGER_KEY_HEADER);
    const charger = key ? await this._chargers.findByKeyHash(hashChargerKey(key)) : null;
    if (!charger) throw new AppError(CHARGING_MESSAGES.CHARGER_KEY_INVALID, StatusCode.UNAUTHORIZED, ERROR_CODES.CHARGER_KEY_INVALID);
    req.charger = { id: charger._id.toString(), stationId: charger.stationId.toString(), chargerIndex: charger.chargerIndex };
  }
}
