import type { NextResponse } from "next/server";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { PlanModel, SubscriptionStatus } from "../models/subscription.model";
import type { GatewayEvent, PlanPricingInput, SubscriptionService } from "../services/subscription/subscription.service";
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

  commissions = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.COMMISSIONS_FETCHED, await this._service.commissions(owner(req)));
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

  payFixed = async (req: IHttpRequest): Promise<NextResponse> => {
    const payment = await this._service.startPayment(owner(req), (req.body as { subscriptionId: string }).subscriptionId);
    return ResponseHelper.success(StatusCode.CREATED, M.PAYMENT_ORDER_CREATED, { payment });
  };

  payFromWallet = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.CREATED, M.PAID_FROM_WALLET, await this._service.payFromWallet(owner(req), (req.body as { subscriptionId: string }).subscriptionId));
  };

  renewFromWallet = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.CREATED, M.PAID_FROM_WALLET, await this._service.renewFromWallet(owner(req)));
  };

  cancel = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.CANCELLED, await this._service.cancel(owner(req)));
  };

  renew = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.CREATED, M.PAYMENT_ORDER_CREATED, { payment: await this._service.renew(owner(req)) });
  };

  verifyPayment = async (req: IHttpRequest): Promise<NextResponse> => {
    const body = req.body as { providerPaymentId: string; signature: string };
    const result = await this._service.verifyPayment(owner(req), req.params.id!, body.providerPaymentId, body.signature);
    if (result.awaitingConfirmation) return ResponseHelper.success(StatusCode.ACCEPTED, M.PAYMENT_AWAITING_CONFIRMATION, result);
    return ResponseHelper.success(StatusCode.OK, M.PAYMENT_VERIFIED, result);
  };

  testPayment = async (req: IHttpRequest): Promise<NextResponse> => {
    const outcome = (req.body as { outcome: "success" | "failure" }).outcome;
    const result = await this._service.testPayment(owner(req), req.params.id!, outcome);
    return ResponseHelper.success(StatusCode.OK, outcome === "success" ? M.PAYMENT_VERIFIED : M.PAYMENT_FAILED, result);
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

  adminRevenue = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.REVENUE_FETCHED, await this._service.revenue());
  };

  adminSummary = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.SUMMARY_FETCHED, await this._service.summary());
  };

  adminPayments = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.PAYMENTS_FETCHED, { payments: await this._service.adminPayments() });
  };

  adminCommissions = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.COMMISSIONS_FETCHED, { commissions: await this._service.adminCommissions() });
  };

  // ---- gateway webhook
  webhook = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._service.handleWebhook(req.rawBody ?? "", req.headers.get("x-signature") ?? undefined, (req.body ?? {}) as GatewayEvent);
    return ResponseHelper.success(StatusCode.OK, "ok");
  };
}
