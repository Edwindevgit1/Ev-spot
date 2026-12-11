import type { Request, Response } from "express";
import { CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { ConversationService } from "../services/conversation.service.js";

type Validated = { params?: { id: string }; query?: { limit?: number; before?: string } };
const v = (res: Response) => res.locals.validated as Validated;

/** HTTP only. Every route sits behind the driver guards: req.driver is the verified driver, the only identity used. */
export class ConversationController {
  constructor(private _service: ConversationService) {}

  create = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.CREATED, CONVERSATION_MESSAGES.CREATED, { conversation: await this._service.create(req.driver!) });
  });

  list = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, CONVERSATION_MESSAGES.FETCHED, { conversations: await this._service.list(req.driver!, v(res).query?.limit ?? 20) });
  });

  get = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, CONVERSATION_MESSAGES.FOUND, await this._service.get(req.driver!, v(res).params!.id, v(res).query?.before));
  });

  remove = catchAsync(async (req: Request, res: Response) => {
    await this._service.delete(req.driver!, v(res).params!.id);
    res.status(204).end();
  });

  postMessage = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, CONVERSATION_MESSAGES.ANSWERED, await this._service.turn(req.driver!, v(res).params!.id, req.body, req.requestId));
  });

  selectStation = catchAsync(async (req: Request, res: Response) => {
    const conversation = await this._service.selectStation(req.driver!, v(res).params!.id, (req.body as { stationId: string }).stationId, req.requestId);
    ResponseHelper.success(res, StatusCode.OK, CONVERSATION_MESSAGES.STATION_SELECTED, { conversation });
  });
}
