import type { Request, Response } from "express";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { WALKIN_MESSAGES } from "../../../shared/constants/messages.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IOwnerWalkInDetailWrapperDTO, IOwnerWalkInListDTO } from "../dtos/ownerWalkIn.dto.js";
import { toOwnerWalkInDetail, toOwnerWalkInRow } from "../mappers/ownerWalkIn.mapper.js";
import type { OwnerWalkInService } from "../services/ownerWalkIn.service.js";

/** HTTP only. Every route sits behind authenticate and authorize("owner"); the service checks each walk-in is at one of the owner's stations. */
export class OwnerWalkInController {
  constructor(private _owner: OwnerWalkInService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { walkIns } = await this._owner.list(req.user!.userId);
    ResponseHelper.success<IOwnerWalkInListDTO>(res, StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toOwnerWalkInRow) });
  });

  get = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { walkIn, station } = await this._owner.get(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(res, StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  });

  /** After an action, the detail is read again so the response is the same full shape as GET. */
  private async respond(req: Request, res: Response, message: string, id: string): Promise<void> {
    const { walkIn, station } = await this._owner.get(req.user!.userId, id);
    ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(res, StatusCode.OK, message, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  }

  accept = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    await this._owner.accept(req.user!.userId, id, req.body.chargerIndex);
    await this.respond(req, res, WALKIN_MESSAGES.ACCEPTED, id);
  });

  reject = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    await this._owner.reject(req.user!.userId, id, req.body.reason);
    await this.respond(req, res, WALKIN_MESSAGES.REJECTED, id);
  });

  cancel = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    await this._owner.cancelReservation(req.user!.userId, id, req.body.reason);
    await this.respond(req, res, WALKIN_MESSAGES.OWNER_CANCELLED, id);
  });

  start = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    await this._owner.start(req.user!.userId, id, { current: req.body.socCurrent, target: req.body.socTarget });
    await this.respond(req, res, WALKIN_MESSAGES.STARTED, id);
  });

  finish = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    await this._owner.finish(req.user!.userId, id, req.body.consumedKwh);
    await this.respond(req, res, WALKIN_MESSAGES.FINISHED, id);
  });
}
