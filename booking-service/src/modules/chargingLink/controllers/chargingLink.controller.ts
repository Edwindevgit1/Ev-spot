import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ChargingLinkService, SessionKind } from "@/modules/chargingLink/services/chargingLink.service";
import { StatusCode } from "@/shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";

export class ChargingLinkController {
  constructor(private _link: ChargingLinkService) {}

  session = async (req: IHttpRequest) => {
    const session = await this._link.sessionOnCharger(req.query.get("stationId")!, Number(req.query.get("chargerIndex")));
    return ResponseHelper.success(StatusCode.OK, "Session on the charger.", { session });
  };

  energy = async (req: IHttpRequest) => {
    const { kind, id, consumedKwh } = req.body as { kind: SessionKind; id: string; consumedKwh: number };
    return ResponseHelper.success(StatusCode.OK, "Energy reading handled.", await this._link.recordEnergy(kind, id, consumedKwh));
  };
}
