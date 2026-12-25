import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { CHARGING_MESSAGES } from "../constants/messages";
import { CHARGER_KEY_HEADER } from "../constants/routes";
import { AppError } from "../utils/app-error";
import type { RequestWithCharger } from "../utils/types/request-with-charger.type";
import { hashChargerKey } from "./domain/charger-key";
import { ChargerRepository } from "./infrastructure/persistence/charger.repository";

/** Guards /charger/*: a report counts only from a registered charger, and the key says which one it is. */
@Injectable()
export class ChargerGuard implements CanActivate {
  constructor(private readonly chargerRepository: ChargerRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithCharger>();
    const key = request.headers[CHARGER_KEY_HEADER];
    const charger = key ? await this.chargerRepository.findByKeyHash(hashChargerKey(String(key))) : null;
    if (!charger) throw new AppError(CHARGING_MESSAGES.CHARGER_KEY_INVALID, HttpStatus.UNAUTHORIZED, ERROR_CODES.CHARGER_KEY_INVALID);
    request.charger = { id: charger._id.toString(), stationId: charger.stationId.toString(), chargerIndex: charger.chargerIndex };
    return true;
  }
}
