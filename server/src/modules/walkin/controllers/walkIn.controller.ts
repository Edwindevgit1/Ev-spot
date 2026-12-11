import type { Request, Response } from "express";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { WALKIN_MESSAGES } from "../../../shared/constants/messages.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IWalkInListDTO, IWalkInWrapperDTO } from "../dtos/walkIn.dto.js";
import { toWalkInDTO } from "../mappers/walkIn.mapper.js";
import type { WalkInService } from "../services/walkIn.service.js";

/** HTTP only. Every route sits behind authenticate and authorize("user"). */
export class WalkInController {
  constructor(private _walkIns: WalkInService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const walkIns = await this._walkIns.list(req.user!.userId);
    ResponseHelper.success<IWalkInListDTO>(res, StatusCode.OK, WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toWalkInDTO) });
  });

  request = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { stationId, carId, clientRequestId } = req.body as { stationId: string; carId: string; clientRequestId?: string };
    const { walkIn, replayed } = await this._walkIns.request(req.user!.userId, stationId, carId, clientRequestId);
    // 201 for a new walk-in; 200 for a repeat of one made earlier with the same key. `replayed` only for callers that sent a key.
    ResponseHelper.success<IWalkInWrapperDTO>(res, replayed ? StatusCode.OK : StatusCode.CREATED, WALKIN_MESSAGES.REQUESTED, {
      walkIn: toWalkInDTO(walkIn),
      ...(clientRequestId ? { replayed } : {}),
    });
  });

  cancel = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const walkIn = await this._walkIns.cancel(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IWalkInWrapperDTO>(res, StatusCode.OK, WALKIN_MESSAGES.CANCELLED, { walkIn: toWalkInDTO(walkIn) });
  });

  pay = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const walkIn = await this._walkIns.pay(req.user!.userId, String(req.params.id), (req.body as { expectedAmountPaise?: number } | undefined)?.expectedAmountPaise);
    ResponseHelper.success<IWalkInWrapperDTO>(res, StatusCode.OK, WALKIN_MESSAGES.PAID, { walkIn: toWalkInDTO(walkIn) });
  });
}
