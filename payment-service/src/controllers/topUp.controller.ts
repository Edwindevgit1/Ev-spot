import type { NextResponse } from "next/server";
import { TOP_UP_MESSAGES as M } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { TopUpService } from "../services/topup/topUp.service";
import { ResponseHelper } from "../utils/ResponseHelper";

/** HTTP only: adding money to a wallet through Razorpay. */
export class TopUpController {
  constructor(private _service: TopUpService) {}

  options = async (): Promise<NextResponse> => ResponseHelper.success(StatusCode.OK, M.OPTIONS_FETCHED, this._service.options());

  start = async (req: IHttpRequest): Promise<NextResponse> => {
    const order = await this._service.start(req.user!, (req.body as { amountRupees: number }).amountRupees);
    return ResponseHelper.success(StatusCode.CREATED, M.STARTED, order);
  };

  confirm = async (req: IHttpRequest): Promise<NextResponse> => {
    const { paymentId, signature } = req.body as { paymentId: string; signature: string };
    const credited = await this._service.confirm(req.user!, req.params.id!, paymentId, signature);
    return ResponseHelper.success(credited ? StatusCode.OK : StatusCode.ACCEPTED, credited ? M.CREDITED : M.ON_ITS_WAY, { credited });
  };

  webhook = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._service.handleWebhook(req.rawBody ?? Buffer.alloc(0), req.headers.get("x-razorpay-signature") ?? undefined, req.body);
    return ResponseHelper.success(StatusCode.OK, "ok");
  };
}
