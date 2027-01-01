import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Res, UseGuards } from "@nestjs/common";
import { ApiBody, ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { BOOKING_CANCELS, BOOKING_CREATES, BOOKING_PAYMENTS, BOOKING_REQUEST_CLOSES, SLOT_LOOKUPS } from "../constants/limits";
import { BOOKING_MESSAGES } from "../constants/messages";
import { PayEnergyDto } from "../energy-payments/dto/pay-energy.dto";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { OptionalBody } from "../utils/optional-body.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { SLOT_MINUTES } from "./booking.constants";
import { BookingsService } from "./bookings.service";
import { QuoteQueryDto, SlotsQueryDto, TakenQueryDto } from "./dto/booking-query.dto";
import { BookingCreatedDto, BookingListDto, BookingRequestCloseDto, BookingWrapperDto, QuoteDto, SlotListDto, TakenStartsDto } from "./dto/booking.dto";
import { BookingRequestParamDto, CreateBookingDto } from "./dto/create-booking.dto";
import { toBookingDto } from "./mappers/booking.mapper";
import { RescheduleBookingDto } from "./dto/reschedule-booking.dto";

/** A driver's own bookings. */
@ApiCookieAuth()
@ApiTags("Bookings")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("bookings")
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  /** The driver's bookings, newest slot first. */
  @ApiResult(HttpStatus.OK, BookingListDto)
  @Get()
  async list(@CurrentUser() user: JwtPayload) {
    const bookings = await this.bookingsService.list(user.userId);
    return success<BookingListDto>(BOOKING_MESSAGES.FETCHED, { bookings: bookings.map(toBookingDto) });
  }

  /** Books a slot and takes the booking fee. 201 for a new booking; 200 for a repeat of one made earlier with the same key. */
  @ApiResult(HttpStatus.CREATED, BookingCreatedDto)
  @RateLimit(BOOKING_CREATES)
  @Post()
  async create(@CurrentUser() user: JwtPayload, @Body() body: CreateBookingDto, @Res({ passthrough: true }) response: Response) {
    const soc = body.socCurrent === undefined || body.socTarget === undefined ? undefined : { current: body.socCurrent, target: body.socTarget };
    const { booking, replayed } = await this.bookingsService.place(user.userId, body.stationId, body.carId, body.startsAt, soc, body.chargerIndex, body.clientRequestId);
    if (replayed) response.status(HttpStatus.OK);
    // `replayed` is only reported to callers that sent a key.
    return success<BookingCreatedDto>(BOOKING_MESSAGES.BOOKED, { booking: toBookingDto(booking), ...(body.clientRequestId ? { replayed } : {}) });
  }

  /** What a booking would cost: the estimated energy at the station's tariff, and the fee paid now. */
  @ApiResult(HttpStatus.OK, QuoteDto)
  @ApiQuery({ type: QuoteQueryDto })
  @Get("quote")
  async quote(@CurrentUser() user: JwtPayload, @QueryFields() q: QuoteQueryDto) {
    return success<QuoteDto>(BOOKING_MESSAGES.QUOTED, await this.bookingsService.quote(user.userId, q.stationId, q.carId, { current: q.socCurrent, target: q.socTarget }, q.chargerIndex));
  }

  /** One day's bookable slots at a station, per charger that fits the car. */
  @ApiResult(HttpStatus.OK, SlotListDto)
  @ApiQuery({ type: SlotsQueryDto })
  @RateLimit(SLOT_LOOKUPS)
  @Get("slots")
  async slots(@CurrentUser() user: JwtPayload, @QueryFields() q: SlotsQueryDto) {
    const list = await this.bookingsService.availableSlots(user.userId, q.stationId, q.carId, q.date, q.chargerIndex);
    return success<SlotListDto>(BOOKING_MESSAGES.SLOTS_FETCHED, { ...list, timeZone: "Asia/Kolkata", slotMinutes: SLOT_MINUTES, checkedAt: new Date().toISOString() });
  }

  /** Start times already booked on one charger between two moments. */
  @ApiResult(HttpStatus.OK, TakenStartsDto)
  @ApiQuery({ type: TakenQueryDto })
  @Get("taken")
  async taken(@CurrentUser() user: JwtPayload, @QueryFields() q: TakenQueryDto) {
    return success<TakenStartsDto>(BOOKING_MESSAGES.FETCHED, await this.bookingsService.takenStarts(user.userId, q.stationId, q.chargerIndex, new Date(q.from), new Date(q.to)));
  }

  /** For a client that lost the answer to a request with a key. Only `closed` proves no booking exists, or can be made, under it. */
  @ApiResult(HttpStatus.OK, BookingRequestCloseDto)
  @RateLimit(BOOKING_REQUEST_CLOSES)
  @Post("requests/:clientRequestId/close")
  async closeRequest(@CurrentUser() user: JwtPayload, @Param() { clientRequestId }: BookingRequestParamDto) {
    const { outcome, booking } = await this.bookingsService.closeRequest(user.userId, clientRequestId);
    return success<BookingRequestCloseDto>(BOOKING_MESSAGES.REQUEST_CLOSE_CHECKED, { outcome, ...(booking ? { booking: toBookingDto(booking) } : {}) });
  }

  /** Cancels at once. The booking fee is refunded only when it is cancelled early enough. */
  @ApiResult(HttpStatus.OK, BookingWrapperDto)
  @RateLimit(BOOKING_CANCELS)
  @Patch(":id/cancel")
  async cancel(@CurrentUser() user: JwtPayload, @Param("id") id: string) {
    const booking = await this.bookingsService.cancel(user.userId, id);
    const message = booking.refundedPaise ? BOOKING_MESSAGES.CANCELLED : BOOKING_MESSAGES.CANCELLED_NO_REFUND;
    return success<BookingWrapperDto>(message, { booking: toBookingDto(booking) });
  }

  /** Moves the booking to another free slot on the same charger: once, and only well before it starts. */
  @ApiResult(HttpStatus.OK, BookingWrapperDto)
  @RateLimit(BOOKING_CANCELS)
  @Patch(":id/reschedule")
  async reschedule(@CurrentUser() user: JwtPayload, @Param("id") id: string, @Body() { startsAt }: RescheduleBookingDto) {
    return success<BookingWrapperDto>(BOOKING_MESSAGES.RESCHEDULED, { booking: toBookingDto(await this.bookingsService.reschedule(user.userId, id, startsAt)) });
  }

  /** Pays for the energy used, from the driver's wallet, and completes the session. */
  @ApiResult(HttpStatus.OK, BookingWrapperDto)
  @ApiBody({ type: PayEnergyDto, required: false })
  @RateLimit(BOOKING_PAYMENTS)
  @Patch(":id/pay")
  async pay(@CurrentUser() user: JwtPayload, @Param("id") id: string, @OptionalBody() { expectedAmountPaise }: PayEnergyDto) {
    const booking = await this.bookingsService.payForEnergy(user.userId, id, expectedAmountPaise);
    return success<BookingWrapperDto>(BOOKING_MESSAGES.PAID, { booking: toBookingDto(booking) });
  }
}
