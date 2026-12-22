import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { StatusCode } from "../../shared/constants/statusCode";
import { STUCK_PAYMENT_MESSAGES } from "../../shared/constants/messages";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IOwnerBookingWrapperDTO } from "../booking/dtos/ownerBooking.dto";
import { toOwnerDetailDTO } from "../booking/mappers/ownerBooking.mapper";
import type { OwnerBookingService } from "../booking/services/ownerBooking.service";
import type { IOwnerWalkInDetailWrapperDTO } from "../walkin/dtos/ownerWalkIn.dto";
import { toOwnerWalkInDetail } from "../walkin/mappers/ownerWalkIn.mapper";
import type { OwnerWalkInService } from "../walkin/services/ownerWalkIn.service";
import type { SessionKind } from "./energyPayment.service";
import type { IAttentionListDTO } from "./ownerPaymentView";
import type { PaymentAttentionService } from "./paymentAttention.service";
import type { StuckPaymentService } from "./stuckPayment.service";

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

  correctBooking = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    const body = req.body as { consumedKwh: number; reason: string };
    await this._stuck.correctEnergy("booking", req.user!.userId, id, body.consumedKwh, body.reason);
    const booking = await this._ownerBookings.get(req.user!.userId, id);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, STUCK_PAYMENT_MESSAGES.CORRECTED, { booking: toOwnerDetailDTO(booking) });
  };

  correctWalkIn = async (req: IHttpRequest) => {
    const id = String(req.params.id);
    const body = req.body as { consumedKwh: number; reason: string };
    await this._stuck.correctEnergy("walk_in", req.user!.userId, id, body.consumedKwh, body.reason);
    const { walkIn, station } = await this._ownerWalkIns.get(req.user!.userId, id);
    return ResponseHelper.success<IOwnerWalkInDetailWrapperDTO>(StatusCode.OK, STUCK_PAYMENT_MESSAGES.CORRECTED, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  };

  /** The server prices a proposed correction, so the owner sees the new amount before sending it. Nothing is written. */
  private preview(kind: SessionKind) {
    return async (req: IHttpRequest) => {
      const kwh = Number(req.query.get("consumedKwh"));
      const preview = await this._stuck.previewCorrection(kind, req.user!.userId, String(req.params.id), kwh);
      return ResponseHelper.success<{ preview: typeof preview }>(StatusCode.OK, STUCK_PAYMENT_MESSAGES.PREVIEWED, { preview });
    };
  }
  previewBooking = this.preview("booking");
  previewWalkIn = this.preview("walk_in");

  /** Admin: the sessions still waiting for their energy payment. */
  attention = async () => {
    return ResponseHelper.success<IAttentionListDTO>(StatusCode.OK, STUCK_PAYMENT_MESSAGES.ATTENTION_FETCHED, await this._attention!.list());
  };

  private writeOff(kind: SessionKind) {
    return async (req: IHttpRequest) => {
      const s = await this._stuck.writeOff(kind, req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
      const writtenOffAt = (s as unknown as { writtenOffAt?: Date }).writtenOffAt;
      return ResponseHelper.success<IWriteOffDTO>(StatusCode.OK, STUCK_PAYMENT_MESSAGES.WRITTEN_OFF, {
        session: { id: s._id.toString(), kind, status: s.status, ...(writtenOffAt ? { writtenOffAt: writtenOffAt.toISOString() } : {}) },
      });
    };
  }
  writeOffBooking = this.writeOff("booking");
  writeOffWalkIn = this.writeOff("walk_in");
}
