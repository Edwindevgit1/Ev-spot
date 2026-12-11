import type { Request, Response } from "express";
import { ACTION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { ApprovalService } from "../services/approval.service.js";
import type { ProposalService } from "../services/proposal.service.js";
import type { WalkInApprovalService } from "../services/walkInApproval.service.js";
import type { WalkInProposalService } from "../services/walkInProposal.service.js";
import type { CreateProposalBody, CreateWalkInProposalBody } from "../validations/action.validations.js";

type Params = { id: string; actionId?: string };
const params = (res: Response) => (res.locals.validated as { params: Params }).params;

/** HTTP only. Behind the driver guards: req.driver is the verified driver, the only identity used. */
export class ActionController {
  constructor(
    private _proposals: ProposalService,
    private _approvals: ApprovalService,
    private _walkInProposals?: WalkInProposalService,
    private _walkInApprovals?: WalkInApprovalService,
  ) {}

  propose = catchAsync(async (req: Request, res: Response) => {
    const action = await this._proposals.propose(req.driver!, params(res).id, req.body as CreateProposalBody, req.requestId);
    ResponseHelper.success(res, StatusCode.CREATED, ACTION_MESSAGES.PROPOSED, { action });
  });

  /** Only mounted when the walk-in proposal service is configured (see action.route.ts). */
  proposeWalkIn = catchAsync(async (req: Request, res: Response) => {
    const action = await this._walkInProposals!.propose(req.driver!, params(res).id, req.body as CreateWalkInProposalBody, req.requestId);
    ResponseHelper.success(res, StatusCode.CREATED, ACTION_MESSAGES.WALK_IN_PROPOSED, { action });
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

  /** Walk-in approval and rejection: their own handlers and service, only mounted with it (see action.route.ts). */
  approveWalkIn = catchAsync(async (req: Request, res: Response) => {
    const { id, actionId } = params(res);
    const result = await this._walkInApprovals!.approve(req.driver!, id, actionId!, (req.body as { paramsHash: string }).paramsHash, req.requestId!);
    ResponseHelper.success(res, StatusCode.OK, ACTION_MESSAGES.WALK_IN_APPROVED, result);
  });

  rejectWalkIn = catchAsync(async (req: Request, res: Response) => {
    const { id, actionId } = params(res);
    ResponseHelper.success(res, StatusCode.OK, ACTION_MESSAGES.REJECTED, { action: await this._walkInApprovals!.reject(req.driver!, id, actionId!) });
  });
}
