import type { Request, Response } from "express";
import { ACTION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { ApprovalService } from "../services/approval.service.js";
import type { ProposalService } from "../services/proposal.service.js";
import type { CreateProposalBody } from "../validations/action.validations.js";

type Params = { id: string; actionId?: string };
const params = (res: Response) => (res.locals.validated as { params: Params }).params;

/** HTTP only. Behind the driver guards: req.driver is the verified driver, the only identity used. */
export class ActionController {
  constructor(
    private _proposals: ProposalService,
    private _approvals: ApprovalService,
  ) {}

  propose = catchAsync(async (req: Request, res: Response) => {
    const action = await this._proposals.propose(req.driver!, params(res).id, req.body as CreateProposalBody, req.requestId);
    ResponseHelper.success(res, StatusCode.CREATED, ACTION_MESSAGES.PROPOSED, { action });
  });

  approve = catchAsync(async (req: Request, res: Response) => {
    const { id, actionId } = params(res);
    const result = await this._approvals.approve(req.driver!, id, actionId!, (req.body as { paramsHash: string }).paramsHash, req.requestId!);
    ResponseHelper.success(res, StatusCode.OK, ACTION_MESSAGES.APPROVED, result);
  });

  reject = catchAsync(async (req: Request, res: Response) => {
    const { id, actionId } = params(res);
    ResponseHelper.success(res, StatusCode.OK, ACTION_MESSAGES.REJECTED, { action: await this._approvals.reject(req.driver!, id, actionId!) });
  });
}
