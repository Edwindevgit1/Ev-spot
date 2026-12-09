import type { Request, Response } from "express";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IBookingListDTO, IBookingWrapperDTO, IQuoteDTO } from "../dtos/booking.dto.js";
import { toBookingDTO } from "../mappers/booking.mapper.js";
import type { BookingService } from "../services/booking.service.js";

/** HTTP only. Every route sits behind authenticate and authorize("user"). */
export class BookingController {
  constructor(private _bookings: BookingService) {}

  quote = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const chargerIndex = req.query.chargerIndex !== undefined ? Number(req.query.chargerIndex) : undefined;
    const soc = { current: Number(req.query.socCurrent), target: Number(req.query.socTarget) };
    const q = await this._bookings.quote(req.user!.userId, String(req.query.stationId), String(req.query.carId), soc, chargerIndex);
    ResponseHelper.success<IQuoteDTO>(res, StatusCode.OK, BOOKING_MESSAGES.QUOTED, q);
  });

  taken = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const starts = await this._bookings.takenStarts(String(req.query.stationId), Number(req.query.chargerIndex), new Date(String(req.query.from)), new Date(String(req.query.to)));
    ResponseHelper.success<{ starts: string[] }>(res, StatusCode.OK, BOOKING_MESSAGES.FETCHED, { starts });
  });

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const bookings = await this._bookings.list(req.user!.userId);
    ResponseHelper.success<IBookingListDTO>(res, StatusCode.OK, BOOKING_MESSAGES.FETCHED, { bookings: bookings.map((b) => toBookingDTO(b)) });
  });

  create = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const body = req.body as { stationId: string; carId: string; startsAt: string; socCurrent: number; socTarget: number; chargerIndex?: number };
    const booking = await this._bookings.book(req.user!.userId, body.stationId, body.carId, body.startsAt, { current: body.socCurrent, target: body.socTarget }, body.chargerIndex);
    ResponseHelper.success<IBookingWrapperDTO>(res, StatusCode.CREATED, BOOKING_MESSAGES.BOOKED, { booking: toBookingDTO(booking) });
  });

  pay = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._bookings.payForEnergy(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.PAID, { booking: toBookingDTO(booking) });
  });

  cancel = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._bookings.cancel(req.user!.userId, String(req.params.id), (req.body as { reason?: string } | undefined)?.reason);
    // A late cancellation is only a request until the owner decides, so say which one happened.
    ResponseHelper.success<IBookingWrapperDTO>(res, StatusCode.OK, booking.status === "cancelled" ? BOOKING_MESSAGES.CANCELLED : BOOKING_MESSAGES.CANCEL_REQUESTED, { booking: toBookingDTO(booking) });
  });
}
