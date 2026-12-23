import type { NextResponse } from "next/server";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { PlanModel, SubscriptionStatus } from "../constants/subscription.constants";
import type { PlanPricingInput, SubscriptionService } from "../services/subscription/subscription.service";
import { ResponseHelper } from "../utils/ResponseHelper";

const owner = (req: IHttpRequest) => req.user!.userId;

/** HTTP only. Owner routes need a signed-in owner, admin routes an admin: see the route files. */
export class SubscriptionController {
  constructor(private _service: SubscriptionService) {}

  // ---- owner
  plans = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.PLANS_FETCHED, await this._service.plans(owner(req)));
  };

  current = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.CURRENT_FETCHED, await this._service.current(owner(req)));
  };

  history = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.HISTORY_FETCHED, await this._service.history(owner(req)));
  };

  select = async (req: IHttpRequest): Promise<NextResponse> => {
    const subscription = await this._service.select(owner(req), (req.body as { model: PlanModel }).model);
    return ResponseHelper.success(StatusCode.CREATED, M.SELECTED, { subscription });
  };

  acceptCommission = async (req: IHttpRequest): Promise<NextResponse> => {
    const body = req.body as { subscriptionId: string; accept: boolean };
    const subscription = await this._service.acceptCommission(owner(req), body.subscriptionId, body.accept);
    return ResponseHelper.success(StatusCode.OK, M.COMMISSION_ACTIVATED, { subscription });
  };

  cancel = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.CANCELLED, await this._service.cancel(owner(req)));
  };

  // ---- admin
  adminPlans = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.PLANS_FETCHED, { plans: await this._service.adminPlans() });
  };

  updatePlan = async (req: IHttpRequest): Promise<NextResponse> => {
    const plan = await this._service.updatePlan(req.user!.userId, req.params.model as PlanModel, req.body as PlanPricingInput);
    return ResponseHelper.success(StatusCode.OK, M.PLAN_UPDATED, { plan });
  };

  setEnabled = async (req: IHttpRequest): Promise<NextResponse> => {
    const enabled = (req.body as { enabled: boolean }).enabled;
    const plan = await this._service.updatePlan(req.user!.userId, req.params.model as PlanModel, { enabled });
    return ResponseHelper.success(StatusCode.OK, enabled ? M.PLAN_ENABLED : M.PLAN_DISABLED, { plan });
  };

  adminOwners = async (req: IHttpRequest): Promise<NextResponse> => {
    const status = (req.query.get("status") ?? undefined) as SubscriptionStatus | "none" | "cancelled" | undefined;
    return ResponseHelper.success(StatusCode.OK, M.OWNERS_FETCHED, { owners: await this._service.owners(status) });
  };

  adminOwnerStanding = async (req: IHttpRequest): Promise<NextResponse> => {
    const standing = await this._service.ownerStanding(req.params.id!);
    return ResponseHelper.success(StatusCode.OK, M.OWNERS_FETCHED, { standing });
  };

  adminSummary = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.SUMMARY_FETCHED, await this._service.summary());
  };
}
