import type { Request, Response } from "express";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IOwnerBookingListDTO, IOwnerBookingWrapperDTO } from "../dtos/ownerBooking.dto.js";
import { toOwnerDetailDTO, toOwnerRowDTO } from "../mappers/ownerBooking.mapper.js";
import type { IssueKind } from "../models/booking.model.js";
import type { OwnerBookingService } from "../services/ownerBooking.service.js";

/** HTTP only. Every route sits behind authenticate and authorize("owner"). */
export class OwnerBookingController {
  constructor(private _owner: OwnerBookingService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const bookings = await this._owner.list(req.user!.userId);
    ResponseHelper.success<IOwnerBookingListDTO>(res, StatusCode.OK, BOOKING_MESSAGES.FETCHED, { bookings: bookings.map(toOwnerRowDTO) });
  });

  get = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.get(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.FETCHED, { booking: toOwnerDetailDTO(booking) });
  });

  confirm = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.confirm(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.CONFIRMED, { booking: toOwnerDetailDTO(booking) });
  });

  cancel = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.cancel(req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.OWNER_CANCELLED, { booking: toOwnerDetailDTO(booking) });
  });

  reject = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.reject(req.user!.userId, String(req.params.id), (req.body as { reason: string }).reason);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.REJECTED, { booking: toOwnerDetailDTO(booking) });
  });

  start = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.start(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.SESSION_STARTED, { booking: toOwnerDetailDTO(booking) });
  });

  complete = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.complete(req.user!.userId, String(req.params.id), (req.body as { consumedKwh: number }).consumedKwh);
    // With money to collect, the session waits for the driver to pay.
    const message = booking.status === "awaiting_payment" ? BOOKING_MESSAGES.PAYMENT_REQUESTED : BOOKING_MESSAGES.SESSION_COMPLETED;
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, message, { booking: toOwnerDetailDTO(booking) });
  });

  approveCancellation = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.approveCancellation(req.user!.userId, String(req.params.id), (req.body as { note?: string } | undefined)?.note);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.CANCEL_APPROVED, { booking: toOwnerDetailDTO(booking) });
  });

  rejectCancellation = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._owner.rejectCancellation(req.user!.userId, String(req.params.id), (req.body as { note?: string } | undefined)?.note);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.CANCEL_REJECTED, { booking: toOwnerDetailDTO(booking) });
  });

  reportIssue = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const body = req.body as { kind: IssueKind; note: string };
    const booking = await this._owner.reportIssue(req.user!.userId, String(req.params.id), body.kind, body.note);
    ResponseHelper.success<IOwnerBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.ISSUE_REPORTED, { booking: toOwnerDetailDTO(booking) });
  });
}
