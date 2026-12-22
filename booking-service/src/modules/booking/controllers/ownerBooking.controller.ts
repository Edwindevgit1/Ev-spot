import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages";
import { StatusCode } from "../../../shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IOwnerBookingListDTO, IOwnerBookingWrapperDTO } from "../dtos/ownerBooking.dto";
import { toOwnerDetailDTO, toOwnerRowDTO } from "../mappers/ownerBooking.mapper";
import type { IssueKind } from "../models/booking.model";
import type { OwnerBookingService } from "../services/ownerBooking.service";

/** HTTP only. Every route sits behind authenticate and authorize("owner"). */
export class OwnerBookingController {
  constructor(private _owner: OwnerBookingService) {}

  list = async (req: IHttpRequest) => {
    const bookings = await this._owner.list(req.user!.userId);
    return ResponseHelper.success<IOwnerBookingListDTO>(StatusCode.OK, BOOKING_MESSAGES.FETCHED, { bookings: bookings.map(toOwnerRowDTO) });
  };

  get = async (req: IHttpRequest) => {
    const booking = await this._owner.get(req.user!.userId, String(req.params.id));
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.FETCHED, { booking: toOwnerDetailDTO(booking) });
  };

  confirm = async (req: IHttpRequest) => {
    const booking = await this._owner.confirm(req.user!.userId, String(req.params.id));
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.CONFIRMED, { booking: toOwnerDetailDTO(booking) });
  };

  cancel = async (req: IHttpRequest) => {
    const booking = await this._owner.cancel(req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.OWNER_CANCELLED, { booking: toOwnerDetailDTO(booking) });
  };

  reject = async (req: IHttpRequest) => {
    const booking = await this._owner.reject(req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.REJECTED, { booking: toOwnerDetailDTO(booking) });
  };

  start = async (req: IHttpRequest) => {
    const booking = await this._owner.start(req.user!.userId, String(req.params.id));
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.SESSION_STARTED, { booking: toOwnerDetailDTO(booking) });
  };

  complete = async (req: IHttpRequest) => {
    const booking = await this._owner.complete(req.user!.userId, String(req.params.id), (req.body as { consumedKwh: number }).consumedKwh);
    // With money to collect, the session waits for the driver to pay.
    const message = booking.status === "awaiting_payment" ? BOOKING_MESSAGES.PAYMENT_REQUESTED : BOOKING_MESSAGES.SESSION_COMPLETED;
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, message, { booking: toOwnerDetailDTO(booking) });
  };

  approveCancellation = async (req: IHttpRequest) => {
    const booking = await this._owner.approveCancellation(req.user!.userId, String(req.params.id), (req.body as { note?: string } | undefined)?.note);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.CANCEL_APPROVED, { booking: toOwnerDetailDTO(booking) });
  };

  rejectCancellation = async (req: IHttpRequest) => {
    const booking = await this._owner.rejectCancellation(req.user!.userId, String(req.params.id), (req.body as { note?: string } | undefined)?.note);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.CANCEL_REJECTED, { booking: toOwnerDetailDTO(booking) });
  };

  reportIssue = async (req: IHttpRequest) => {
    const body = req.body as { kind: IssueKind; note: string };
    const booking = await this._owner.reportIssue(req.user!.userId, String(req.params.id), body.kind, body.note);
    return ResponseHelper.success<IOwnerBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.ISSUE_REPORTED, { booking: toOwnerDetailDTO(booking) });
  };
}
