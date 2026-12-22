import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages";
import { StatusCode } from "../../../shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";
import type { IBookingCreatedDTO, IBookingRequestCloseDTO, IBookingListDTO, IBookingWrapperDTO, IQuoteDTO, ISlotListDTO } from "../dtos/booking.dto";
import { toBookingDTO } from "../mappers/booking.mapper";
import { SLOT_MINUTES } from "../constants/booking.constants";
import type { BookingService } from "../services/booking.service";

/** HTTP only. Every route sits behind authenticate and authorize("user"). */
export class BookingController {
  constructor(private _bookings: BookingService) {}

  quote = async (req: IHttpRequest) => {
    const chargerIndex = req.query.has("chargerIndex") ? Number(req.query.get("chargerIndex")) : undefined;
    const soc = { current: Number(req.query.get("socCurrent")), target: Number(req.query.get("socTarget")) };
    const q = await this._bookings.quote(req.user!.userId, String(req.query.get("stationId")), String(req.query.get("carId")), soc, chargerIndex);
    return ResponseHelper.success<IQuoteDTO>(StatusCode.OK, BOOKING_MESSAGES.QUOTED, q);
  };

  taken = async (req: IHttpRequest) => {
    const starts = await this._bookings.takenStarts(
      String(req.query.get("stationId")),
      Number(req.query.get("chargerIndex")),
      new Date(String(req.query.get("from"))),
      new Date(String(req.query.get("to"))),
    );
    return ResponseHelper.success<{ starts: string[] }>(StatusCode.OK, BOOKING_MESSAGES.FETCHED, { starts });
  };

  slots = async (req: IHttpRequest) => {
    const chargerIndex = req.query.has("chargerIndex") ? Number(req.query.get("chargerIndex")) : undefined;
    const list = await this._bookings.availableSlots(req.user!.userId, String(req.query.get("stationId")), String(req.query.get("carId")), String(req.query.get("date")), chargerIndex);
    return ResponseHelper.success<ISlotListDTO>(StatusCode.OK, BOOKING_MESSAGES.SLOTS_FETCHED, {
      ...list,
      timeZone: "Asia/Kolkata",
      slotMinutes: SLOT_MINUTES,
      checkedAt: new Date().toISOString(),
    });
  };

  list = async (req: IHttpRequest) => {
    const bookings = await this._bookings.list(req.user!.userId);
    return ResponseHelper.success<IBookingListDTO>(StatusCode.OK, BOOKING_MESSAGES.FETCHED, { bookings: bookings.map((b) => toBookingDTO(b)) });
  };

  create = async (req: IHttpRequest) => {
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
    return ResponseHelper.success<IBookingCreatedDTO>(replayed ? StatusCode.OK : StatusCode.CREATED, BOOKING_MESSAGES.BOOKED, {
      booking: toBookingDTO(booking),
      ...(body.clientRequestId ? { replayed } : {}),
    });
  };

  closeRequest = async (req: IHttpRequest) => {
    const { outcome, booking } = await this._bookings.closeRequest(req.user!.userId, String(req.params.clientRequestId));
    return ResponseHelper.success<IBookingRequestCloseDTO>(StatusCode.OK, BOOKING_MESSAGES.REQUEST_CLOSE_CHECKED, { outcome, ...(booking ? { booking: toBookingDTO(booking) } : {}) });
  };

  pay = async (req: IHttpRequest) => {
    const booking = await this._bookings.payForEnergy(req.user!.userId, String(req.params.id), (req.body as { expectedAmountPaise?: number } | undefined)?.expectedAmountPaise);
    return ResponseHelper.success<IBookingWrapperDTO>(StatusCode.OK, BOOKING_MESSAGES.PAID, { booking: toBookingDTO(booking) });
  };

  cancel = async (req: IHttpRequest) => {
    const booking = await this._bookings.cancel(req.user!.userId, String(req.params.id), (req.body as { reason?: string } | undefined)?.reason);
    // A late cancellation is only a request until the owner decides, so say which one happened.
    return ResponseHelper.success<IBookingWrapperDTO>(StatusCode.OK, booking.status === "cancelled" ? BOOKING_MESSAGES.CANCELLED : BOOKING_MESSAGES.CANCEL_REQUESTED, {
      booking: toBookingDTO(booking),
    });
  };
}
