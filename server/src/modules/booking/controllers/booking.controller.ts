import type { Request, Response } from "express";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IBookingCreatedDTO, IBookingRequestCloseDTO, IBookingListDTO, IBookingWrapperDTO, IQuoteDTO, ISlotListDTO } from "../dtos/booking.dto.js";
import { toBookingDTO } from "../mappers/booking.mapper.js";
import { SLOT_MINUTES } from "../constants/booking.constants.js";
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

  slots = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const chargerIndex = req.query.chargerIndex !== undefined ? Number(req.query.chargerIndex) : undefined;
    const list = await this._bookings.availableSlots(req.user!.userId, String(req.query.stationId), String(req.query.carId), String(req.query.date), chargerIndex);
    ResponseHelper.success<ISlotListDTO>(res, StatusCode.OK, BOOKING_MESSAGES.SLOTS_FETCHED, {
      ...list,
      timeZone: "Asia/Kolkata",
      slotMinutes: SLOT_MINUTES,
      checkedAt: new Date().toISOString(),
    });
  });

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const bookings = await this._bookings.list(req.user!.userId);
    ResponseHelper.success<IBookingListDTO>(res, StatusCode.OK, BOOKING_MESSAGES.FETCHED, { bookings: bookings.map((b) => toBookingDTO(b)) });
  });

  create = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const body = req.body as { stationId: string; carId: string; startsAt: string; socCurrent: number; socTarget: number; chargerIndex?: number; clientRequestId?: string };
    const { booking, replayed } = await this._bookings.place(
      req.user!.userId,
      body.stationId,
      body.carId,
      body.startsAt,
      { current: body.socCurrent, target: body.socTarget },
      body.chargerIndex,
      body.clientRequestId,
    );
    // 201 for a new booking; 200 for a replay of one made earlier with the same key. `replayed` is only reported to callers that sent a key.
    ResponseHelper.success<IBookingCreatedDTO>(res, replayed ? StatusCode.OK : StatusCode.CREATED, BOOKING_MESSAGES.BOOKED, {
      booking: toBookingDTO(booking),
      ...(body.clientRequestId ? { replayed } : {}),
    });
  });

  closeRequest = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { outcome, booking } = await this._bookings.closeRequest(req.user!.userId, String(req.params.clientRequestId));
    ResponseHelper.success<IBookingRequestCloseDTO>(res, StatusCode.OK, BOOKING_MESSAGES.REQUEST_CLOSE_CHECKED, { outcome, ...(booking ? { booking: toBookingDTO(booking) } : {}) });
  });

  pay = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._bookings.payForEnergy(req.user!.userId, String(req.params.id), (req.body as { expectedAmountPaise?: number } | undefined)?.expectedAmountPaise);
    ResponseHelper.success<IBookingWrapperDTO>(res, StatusCode.OK, BOOKING_MESSAGES.PAID, { booking: toBookingDTO(booking) });
  });

  cancel = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const booking = await this._bookings.cancel(req.user!.userId, String(req.params.id), (req.body as { reason?: string } | undefined)?.reason);
    // A late cancellation is only a request until the owner decides, so say which one happened.
    ResponseHelper.success<IBookingWrapperDTO>(res, StatusCode.OK, booking.status === "cancelled" ? BOOKING_MESSAGES.CANCELLED : BOOKING_MESSAGES.CANCEL_REQUESTED, { booking: toBookingDTO(booking) });
  });
}
