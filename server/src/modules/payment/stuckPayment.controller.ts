import type { Request, Response } from "express";
import { StatusCode } from "../../shared/constants/statusCode.js";
import { STUCK_PAYMENT_MESSAGES } from "../../shared/constants/messages.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../shared/utils/ResponseHelper.js";
import type { IOwnerBookingWrapperDTO } from "../booking/dtos/ownerBooking.dto.js";
import { toOwnerDetailDTO } from "../booking/mappers/ownerBooking.mapper.js";
import type { OwnerBookingService } from "../booking/services/ownerBooking.service.js";
import type { IOwnerWalkInDetailWrapperDTO } from "../walkin/dtos/ownerWalkIn.dto.js";
import { toOwnerWalkInDetail } from "../walkin/mappers/ownerWalkIn.mapper.js";
import type { OwnerWalkInService } from "../walkin/services/ownerWalkIn.service.js";
import type { SessionKind } from "./energyPayment.service.js";
import type { IAttentionListDTO } from "./ownerPaymentView.js";
import type { PaymentAttentionService } from "./paymentAttention.service.js";
import type { StuckPaymentService } from "./stuckPayment.service.js";

export interface IWriteOffDTO {
  session: { id: string; kind: SessionKind; status: string; writtenOffAt?: string };
}

/** HTTP only. The owner routes sit behind authorize("owner") and the admin routes behind authorize("admin"). */
export class StuckPaymentController {
  constructor(
    private _stuck: StuckPaymentService,
    private _ownerBookings: OwnerBookingService,
    private _ownerWalkIns: OwnerWalkInService,
    private _attention?: PaymentAttentionService,
  ) {}

  correctBooking = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const body = req.body as { consumedKwh: number; reason: string };
    await this._stuck.correctEnergy("booking", req.user!.userId, id, body.consumedKwh, body.reason);
    const booking = await this._ownerBookings.get(req.user!.userId, id);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, STUCK_PAYMENT_MESSAGES.CORRECTED, { booking: toOwnerDetailDTO(booking) });
  });

  correctWalkIn = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const body = req.body as { consumedKwh: number; reason: string };
    await this._stuck.correctEnergy("walk_in", req.user!.userId, id, body.consumedKwh, body.reason);
    const { walkIn, station } = await this._ownerWalkIns.get(req.user!.userId, id);
    ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(res, StatusCode.OK, STUCK_PAYMENT_MESSAGES.CORRECTED, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  });

  /** The server prices a proposed correction, so the owner sees the new amount before sending it. Nothing is written. */
  private preview(kind: SessionKind) {
    return catchAsync(async (req: Request, res: Response): Promise<void> => {
      const kwh = Number((req.query as { consumedKwh: string }).consumedKwh);
      const preview = await this._stuck.previewCorrection(kind, req.user!.userId, String(req.params.id), kwh);
      ResponseHelper.success<{ preview: typeof preview }>(res, StatusCode.OK, STUCK_PAYMENT_MESSAGES.PREVIEWED, { preview });
    });
  }
  previewBooking = this.preview("booking");
  previewWalkIn = this.preview("walk_in");

  /** Admin: the sessions still waiting for their energy payment. */
  attention = catchAsync(async (_req: Request, res: Response): Promise<void> => {
    ResponseHelper.success<IAttentionListDTO>(res, StatusCode.OK, STUCK_PAYMENT_MESSAGES.ATTENTION_FETCHED, await this._attention!.list());
  });

  private writeOff(kind: SessionKind) {
    return catchAsync(async (req: Request, res: Response): Promise<void> => {
      const s = await this._stuck.writeOff(kind, req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
      const writtenOffAt = (s as unknown as { writtenOffAt?: Date }).writtenOffAt;
      ResponseHelper.success<IWriteOffDTO>(res, StatusCode.OK, STUCK_PAYMENT_MESSAGES.WRITTEN_OFF, {
        session: { id: s._id.toString(), kind, status: s.status, ...(writtenOffAt ? { writtenOffAt: writtenOffAt.toISOString() } : {}) },
      });
    });
  }
  writeOffBooking = this.writeOff("booking");
  writeOffWalkIn = this.writeOff("walk_in");
}
