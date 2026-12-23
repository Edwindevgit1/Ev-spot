import type { NextResponse } from "next/server";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { GatewayEvent, PlanPaymentService } from "../services/payment/planPayment.service";
import { ResponseHelper } from "../utils/ResponseHelper";

const owner = (req: IHttpRequest) => req.user!.userId;

/** HTTP only. Owner routes need a signed-in owner, admin routes an admin: see the route files. */
export class PlanPaymentController {
  constructor(private _service: PlanPaymentService) {}

  // ---- owner
  commissions = async (req: IHttpRequest): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.COMMISSIONS_FETCHED, await this._service.commissions(owner(req)));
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
  adminRevenue = async (): Promise<NextResponse> => {
    return ResponseHelper.success(StatusCode.OK, M.REVENUE_FETCHED, await this._service.revenue());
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
