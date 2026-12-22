/* What a registered charger sends. */
import { CHARGING_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { toChargingRecordDTO } from "@/mappers/charging.mapper";
import type { IChargingRecord } from "@/models/chargingRecord.model";
import type { ChargingService, Reading } from "@/services/charging/charging.service";
import { ResponseHelper } from "@/utils/ResponseHelper";

export class ChargerController {
  constructor(private _charging: ChargingService) {}

  start = async (req: IHttpRequest) => this.answer(StatusCode.OK, CHARGING_MESSAGES.STARTED, await this._charging.start(req.charger!, req.body as Reading));

  meter = async (req: IHttpRequest) => this.answer(StatusCode.OK, CHARGING_MESSAGES.READING, await this._charging.meter(req.charger!, req.body as Reading));

  stop = async (req: IHttpRequest) => this.answer(StatusCode.OK, CHARGING_MESSAGES.STOPPED, await this._charging.stop(req.charger!, req.body as Reading));

  private answer(status: number, message: string, record: IChargingRecord) {
    return ResponseHelper.success(status, message, { record: toChargingRecordDTO(record) });
  }
}
