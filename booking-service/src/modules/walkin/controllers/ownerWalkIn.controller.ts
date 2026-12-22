import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { StatusCode } from "../../../shared/constants/statusCode";
import { WALKIN_MESSAGES } from "../../../shared/constants/messages";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IOwnerWalkInDetailWrapperDTO, IOwnerWalkInListDTO } from "../dtos/ownerWalkIn.dto";
import { toOwnerWalkInDetail, toOwnerWalkInRow } from "../mappers/ownerWalkIn.mapper";
import type { OwnerWalkInService } from "../services/ownerWalkIn.service";

/** HTTP only. Every route sits behind authenticate and authorize("owner"); the service checks each walk-in is at one of the owner's stations. */
export class OwnerWalkInController {
  constructor(private _owner: OwnerWalkInService) {}

  list = async (req: IHttpRequest) => {
    const { walkIns } = await this._owner.list(req.user!.userId);
    return ResponseHelper.success<IOwnerWalkInListDTO>(StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toOwnerWalkInRow) });
  };

  get = async (req: IHttpRequest) => {
    const { walkIn, station } = await this._owner.get(req.user!.userId, String(req.params.id));
    return ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  };

  /** After an action, the detail is read again so the response is the same full shape as GET. */
  private async respond(req: IHttpRequest, message: string, id: string) {
    const { walkIn, station } = await this._owner.get(req.user!.userId, id);
    return ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(StatusCode.OK, message, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  }

  accept = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    await this._owner.accept(req.user!.userId, id, (req.body as { chargerIndex: number }).chargerIndex);
    return this.respond(req, WALKIN_MESSAGES.ACCEPTED, id);
  };

  reject = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    await this._owner.reject(req.user!.userId, id, (req.body as { reason: string }).reason);
    return this.respond(req, WALKIN_MESSAGES.REJECTED, id);
  };

  cancel = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    await this._owner.cancelReservation(req.user!.userId, id, (req.body as { reason: string }).reason);
    return this.respond(req, WALKIN_MESSAGES.OWNER_CANCELLED, id);
  };

  start = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    await this._owner.start(req.user!.userId, id, { current: (req.body as { socCurrent: number }).socCurrent, target: (req.body as { socTarget: number }).socTarget });
    return this.respond(req, WALKIN_MESSAGES.STARTED, id);
  };

  finish = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    await this._owner.finish(req.user!.userId, id, (req.body as { consumedKwh: number }).consumedKwh);
    return this.respond(req, WALKIN_MESSAGES.FINISHED, id);
  };
}
