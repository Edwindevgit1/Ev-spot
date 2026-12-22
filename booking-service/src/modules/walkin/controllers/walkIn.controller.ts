import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { StatusCode } from "../../../shared/constants/statusCode";
import { WALKIN_MESSAGES } from "../../../shared/constants/messages";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IWalkInListDTO, IWalkInWrapperDTO } from "../dtos/walkIn.dto";
import { toWalkInDTO } from "../mappers/walkIn.mapper";
import type { WalkInService } from "../services/walkIn.service";

/** HTTP only. Every route sits behind authenticate and authorize("user"). */
export class WalkInController {
  constructor(private _walkIns: WalkInService) {}

  list = async (req: IHttpRequest) => {
    const walkIns = await this._walkIns.list(req.user!.userId);
    return ResponseHelper.success<IWalkInListDTO>(StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toWalkInDTO) });
  };

  request = async (req: IHttpRequest) => {
    const { stationId, carId, clientRequestId } = req.body as { stationId: string; carId: string; clientRequestId?: string };
    const { walkIn, replayed } = await this._walkIns.request(req.user!.userId, stationId, carId, clientRequestId);
    // 201 for a new walk-in; 200 for a repeat of one made earlier with the same key. `replayed` only for callers that sent a key.
    return ResponseHelper.success<IWalkInWrapperDTO>(replayed ? StatusCode.OK : StatusCode.CREATED, WALKIN_MESSAGES.REQUESTED, {
      walkIn: toWalkInDTO(walkIn),
      ...(clientRequestId ? { replayed } : {}),
    });
  };

  cancel = async (req: IHttpRequest) => {
    const walkIn = await this._walkIns.cancel(req.user!.userId, String(req.params.id));
    return ResponseHelper.success<IWalkInWrapperDTO>(StatusCode.OK, WALKIN_MESSAGES.CANCELLED, { walkIn: toWalkInDTO(walkIn) });
  };

  pay = async (req: IHttpRequest) => {
    const walkIn = await this._walkIns.pay(req.user!.userId, String(req.params.id), (req.body as { expectedAmountPaise?: number } | undefined)?.expectedAmountPaise);
    return ResponseHelper.success<IWalkInWrapperDTO>(StatusCode.OK, WALKIN_MESSAGES.PAID, { walkIn: toWalkInDTO(walkIn) });
  };
}
