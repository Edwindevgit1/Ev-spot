/* What drivers and station owners read. */
import { CHARGING_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { toChargingRecordDTO } from "@/mappers/charging.mapper";
import type { SessionKind } from "@/models/chargingRecord.model";
import type { ChargingService } from "@/services/charging/charging.service";
import { ResponseHelper } from "@/utils/ResponseHelper";

export class ChargingController {
  constructor(private _charging: ChargingService) {}

  /** `record` is null when no charger recorded the session: most are still entered by the owner. */
  session = async (req: IHttpRequest) => {
    const record = await this._charging.forSession(req.user!.userId, req.params.kind as SessionKind, req.params.id!);
    return ResponseHelper.success(StatusCode.OK, CHARGING_MESSAGES.FETCHED, { record: record ? toChargingRecordDTO(record) : null });
  };

  ownerRecords = async (req: IHttpRequest) => {
    const records = await this._charging.listForOwner(req.user!.userId);
    return ResponseHelper.success(StatusCode.OK, CHARGING_MESSAGES.FETCHED, { records: records.map(toChargingRecordDTO) });
  };
}
