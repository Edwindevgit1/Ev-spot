import type { Request, Response } from "express";
import { SUBSCRIPTION_MESSAGES as M } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { PlanModel, SubscriptionStatus } from "../models/subscription.model.js";
import type { PlanPricingInput, SubscriptionService } from "../services/subscription.service.js";
import type { GatewayEvent } from "../services/subscription.service.js";

const owner = (req: Request) => req.user!.userId;

/** HTTP only. Owner routes sit behind authenticate + authorize("owner"), admin routes behind authorize("admin"). */
export class SubscriptionController {
  constructor(private _service: SubscriptionService) {}

  // ---- owner
  plans = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.PLANS_FETCHED, await this._service.plans(owner(req)));
  });

  current = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.CURRENT_FETCHED, await this._service.current(owner(req)));
  });

  history = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.HISTORY_FETCHED, await this._service.history(owner(req)));
  });

  commissions = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.COMMISSIONS_FETCHED, await this._service.commissions(owner(req)));
  });

  select = catchAsync(async (req: Request, res: Response) => {
    const subscription = await this._service.select(owner(req), (req.body as { model: PlanModel }).model);
    ResponseHelper.success(res, StatusCode.CREATED, M.SELECTED, { subscription });
  });

  acceptCommission = catchAsync(async (req: Request, res: Response) => {
    const body = req.body as { subscriptionId: string; accept: boolean };
    const subscription = await this._service.acceptCommission(owner(req), body.subscriptionId, body.accept);
    ResponseHelper.success(res, StatusCode.OK, M.COMMISSION_ACTIVATED, { subscription });
  });

  payFixed = catchAsync(async (req: Request, res: Response) => {
    const payment = await this._service.startPayment(owner(req), (req.body as { subscriptionId: string }).subscriptionId);
    ResponseHelper.success(res, StatusCode.CREATED, M.PAYMENT_ORDER_CREATED, { payment });
  });

  payFromWallet = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.CREATED, M.PAID_FROM_WALLET, await this._service.payFromWallet(owner(req), (req.body as { subscriptionId: string }).subscriptionId));
  });

  renewFromWallet = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.CREATED, M.PAID_FROM_WALLET, await this._service.renewFromWallet(owner(req)));
  });

  cancel = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.CANCELLED, await this._service.cancel(owner(req)));
  });

  renew = catchAsync(async (req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.CREATED, M.PAYMENT_ORDER_CREATED, { payment: await this._service.renew(owner(req)) });
  });

  verifyPayment = catchAsync(async (req: Request, res: Response) => {
    const body = req.body as { providerPaymentId: string; signature: string };
    const result = await this._service.verifyPayment(owner(req), String(req.params.id), body.providerPaymentId, body.signature);
    if (result.awaitingConfirmation) return void ResponseHelper.success(res, StatusCode.ACCEPTED, M.PAYMENT_AWAITING_CONFIRMATION, result);
    ResponseHelper.success(res, StatusCode.OK, M.PAYMENT_VERIFIED, result);
  });

  testPayment = catchAsync(async (req: Request, res: Response) => {
    const outcome = (req.body as { outcome: "success" | "failure" }).outcome;
    const result = await this._service.testPayment(owner(req), String(req.params.id), outcome);
    ResponseHelper.success(res, StatusCode.OK, outcome === "success" ? M.PAYMENT_VERIFIED : M.PAYMENT_FAILED, result);
  });

  // ---- admin
  adminPlans = catchAsync(async (_req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.PLANS_FETCHED, { plans: await this._service.adminPlans() });
  });

  updatePlan = catchAsync(async (req: Request, res: Response) => {
    const plan = await this._service.updatePlan(req.user!.userId, String(req.params.model) as PlanModel, req.body as PlanPricingInput);
    ResponseHelper.success(res, StatusCode.OK, M.PLAN_UPDATED, { plan });
  });

  setEnabled = catchAsync(async (req: Request, res: Response) => {
    const enabled = (req.body as { enabled: boolean }).enabled;
    const plan = await this._service.updatePlan(req.user!.userId, String(req.params.model) as PlanModel, { enabled });
    ResponseHelper.success(res, StatusCode.OK, enabled ? M.PLAN_ENABLED : M.PLAN_DISABLED, { plan });
  });

  adminOwners = catchAsync(async (req: Request, res: Response) => {
    const status = (req.query as { status?: SubscriptionStatus | "none" | "cancelled" }).status;
    ResponseHelper.success(res, StatusCode.OK, M.OWNERS_FETCHED, { owners: await this._service.owners(status) });
  });

  adminOwnerStanding = catchAsync(async (req: Request, res: Response) => {
    const standing = await this._service.ownerStanding(String(req.params.id));
    ResponseHelper.success(res, StatusCode.OK, M.OWNERS_FETCHED, { standing });
  });

  adminRevenue = catchAsync(async (_req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.REVENUE_FETCHED, await this._service.revenue());
  });

  adminSummary = catchAsync(async (_req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.SUMMARY_FETCHED, await this._service.summary());
  });

  adminPayments = catchAsync(async (_req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.PAYMENTS_FETCHED, { payments: await this._service.adminPayments() });
  });

  adminCommissions = catchAsync(async (_req: Request, res: Response) => {
    ResponseHelper.success(res, StatusCode.OK, M.COMMISSIONS_FETCHED, { commissions: await this._service.adminCommissions() });
  });

  // ---- gateway webhook
  webhook = catchAsync(async (req: Request, res: Response) => {
    const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? "";
    const body = (req.body ?? {}) as GatewayEvent;
    await this._service.handleWebhook(raw, req.header("x-signature") ?? undefined, body);
    res.status(StatusCode.OK).json({ success: true, message: "ok" });
  });
}
