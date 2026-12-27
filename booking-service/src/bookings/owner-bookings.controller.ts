import { Body, Controller, Get, HttpStatus, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBody, ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { OWNER_BOOKING_WRITES } from "../constants/limits";
import { BOOKING_MESSAGES, STUCK_PAYMENT_MESSAGES } from "../constants/messages";
import { CorrectEnergyDto, CorrectionPreviewQueryDto } from "../energy-payments/dto/correct-energy.dto";
import { CorrectionPreviewWrapperDto } from "../energy-payments/dto/energy-correction.dto";
import { StuckPaymentService } from "../energy-payments/stuck-payment.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { type ApiResponseBody, success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { OptionalBody } from "../utils/optional-body.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import type { IBooking } from "./domain/booking";
import { OwnerBookingListDto, OwnerBookingWrapperDto } from "./dto/owner-booking.dto";
import { CancellationDecisionDto, CompleteBookingDto, RejectBookingDto, ReportIssueDto } from "./dto/owner-decision.dto";
import { toOwnerDetailDto, toOwnerRowDto } from "./mappers/owner-booking.mapper";
import { OwnerBookingsService } from "./owner-bookings.service";
import { StartBookingDto } from "./dto/start-booking.dto";

const answer = (message: string, booking: IBooking): ApiResponseBody<OwnerBookingWrapperDto> => success(message, { booking: toOwnerDetailDto(booking) });

/** The bookings at an owner's own stations. The service checks that each one is at a station of theirs. */
@ApiCookieAuth()
@ApiTags("Owner: bookings")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/bookings")
export class OwnerBookingsController {
  constructor(
    private readonly ownerBookingsService: OwnerBookingsService,
    private readonly stuckPaymentService: StuckPaymentService,
  ) {}

  /** Newest first. */
  @ApiResult(HttpStatus.OK, OwnerBookingListDto)
  @Get()
  async list(@CurrentUser() owner: JwtPayload) {
    const bookings = await this.ownerBookingsService.list(owner.userId);
    return success<OwnerBookingListDto>(BOOKING_MESSAGES.FETCHED, { bookings: bookings.map(toOwnerRowDto) });
  }

  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @Get(":id")
  async get(@CurrentUser() owner: JwtPayload, @Param("id") id: string) {
    return answer(BOOKING_MESSAGES.FETCHED, await this.ownerBookingsService.get(owner.userId, id));
  }

  /** Accepts a pending reservation. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/confirm")
  async confirm(@CurrentUser() owner: JwtPayload, @Param("id") id: string) {
    return answer(BOOKING_MESSAGES.CONFIRMED, await this.ownerBookingsService.confirm(owner.userId, id));
  }

  /** Turns a pending reservation down. The driver is refunded and told why. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/reject")
  async reject(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { reason }: RejectBookingDto) {
    return answer(BOOKING_MESSAGES.REJECTED, await this.ownerBookingsService.reject(owner.userId, id, reason));
  }

  /** Cancels a booking the owner had confirmed. The driver is fully refunded. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/cancel")
  async cancel(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { reason }: RejectBookingDto) {
    return answer(BOOKING_MESSAGES.OWNER_CANCELLED, await this.ownerBookingsService.cancel(owner.userId, id, reason));
  }

  /** The car has arrived and charging begins. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/start")
  async start(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @OptionalBody() { socCurrent, socTarget }: StartBookingDto) {
    const levels = socCurrent === undefined || socTarget === undefined ? undefined : { current: socCurrent, target: socTarget };
    return answer(BOOKING_MESSAGES.SESSION_STARTED, await this.ownerBookingsService.start(owner.userId, id, levels));
  }

  /** Charging is done: the energy delivered sets the price, which the driver is asked to pay. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/complete")
  async complete(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { consumedKwh }: CompleteBookingDto) {
    const booking = await this.ownerBookingsService.complete(owner.userId, id, consumedKwh);
    // With money to collect, the session waits for the driver to pay.
    return answer(booking.status === "awaiting_payment" ? BOOKING_MESSAGES.PAYMENT_REQUESTED : BOOKING_MESSAGES.SESSION_COMPLETED, booking);
  }

  /** Approves a late cancellation. The driver is fully refunded. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @ApiBody({ type: CancellationDecisionDto, required: false })
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/cancellation/approve")
  async approveCancellation(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @OptionalBody() { note }: CancellationDecisionDto) {
    return answer(BOOKING_MESSAGES.CANCEL_APPROVED, await this.ownerBookingsService.approveCancellation(owner.userId, id, note));
  }

  /** Does not approve it: the booking is cancelled, and the station keeps the booking fee. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @ApiBody({ type: CancellationDecisionDto, required: false })
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/cancellation/reject")
  async rejectCancellation(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @OptionalBody() { note }: CancellationDecisionDto) {
    return answer(BOOKING_MESSAGES.CANCEL_REJECTED, await this.ownerBookingsService.rejectCancellation(owner.userId, id, note));
  }

  /** Records a charger malfunction or another problem, and tells the driver. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Post(":id/issues")
  async reportIssue(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { kind, note }: ReportIssueDto) {
    return answer(BOOKING_MESSAGES.ISSUE_REPORTED, await this.ownerBookingsService.reportIssue(owner.userId, id, kind, note));
  }

  /** Corrects the energy delivered, while the driver has not paid. The amount due follows. */
  @ApiResult(HttpStatus.OK, OwnerBookingWrapperDto)
  @RateLimit(OWNER_BOOKING_WRITES)
  @Patch(":id/energy-correction")
  async correctEnergy(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { consumedKwh, reason }: CorrectEnergyDto) {
    await this.stuckPaymentService.correctEnergy("booking", owner.userId, id, consumedKwh, reason);
    return answer(STUCK_PAYMENT_MESSAGES.CORRECTED, await this.ownerBookingsService.get(owner.userId, id));
  }

  /** What such a correction would make the driver owe. Nothing is written. */
  @ApiResult(HttpStatus.OK, CorrectionPreviewWrapperDto)
  @ApiQuery({ type: CorrectionPreviewQueryDto })
  @Get(":id/energy-correction/preview")
  async previewCorrection(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @QueryFields() { consumedKwh }: CorrectionPreviewQueryDto) {
    return success<CorrectionPreviewWrapperDto>(STUCK_PAYMENT_MESSAGES.PREVIEWED, { preview: await this.stuckPaymentService.previewCorrection("booking", owner.userId, id, consumedKwh) });
  }
}
