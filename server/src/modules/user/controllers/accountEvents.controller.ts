import type { Request, Response } from "express";
import { USER_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IAccountSyncRequestDTO } from "../dtos/account.dto.js";
import type { IAccountSyncService } from "../interfaces/service/IAccountSyncService.js";

/** What the user service tells this server about accounts. Guarded by the internal service key, not by a session. */
export class AccountEventsController {
  constructor(private _sync: IAccountSyncService) {}

  /** 200 also for an old version: it is already superseded here, so the user service may stop sending it. */
  sync = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const outcome = await this._sync.apply(req.body as IAccountSyncRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, outcome === "applied" ? USER_MESSAGES.ACCOUNT_SYNCED : USER_MESSAGES.ACCOUNT_SYNC_STALE, { outcome });
  });
}
