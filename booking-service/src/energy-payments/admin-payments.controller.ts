import { Body, Controller, Get, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { BOOKING_WRITE_OFFS, WALK_IN_WRITE_OFFS } from "../constants/limits";
import { STUCK_PAYMENT_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import type { PayableSession, SessionKind } from "./domain/payable-session";
import { AttentionListDto } from "./dto/payment-attention.dto";
import { WriteOffDto, WrittenOffDto } from "./dto/write-off.dto";
import { PaymentAttentionService } from "./payment-attention.service";
import { StuckPaymentService } from "./stuck-payment.service";

/** Energy payments that are stuck: which ones, and closing one that cannot be collected. */
@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin")
export class AdminPaymentsController {
  constructor(
    private readonly stuckPaymentService: StuckPaymentService,
    private readonly paymentAttentionService: PaymentAttentionService,
  ) {}

  /** The sessions still waiting for their energy payment, oldest first. */
  @ApiResult(HttpStatus.OK, AttentionListDto)
  @Get("payments/attention")
  async attention() {
    return success<AttentionListDto>(STUCK_PAYMENT_MESSAGES.ATTENTION_FETCHED, await this.paymentAttentionService.list());
  }

  /** The driver is not charged for the energy. The owner still gets the booking fee. */
  @ApiResult(HttpStatus.OK, WrittenOffDto)
  @RateLimit(BOOKING_WRITE_OFFS)
  @Patch("bookings/:id/write-off")
  async writeOffBooking(@CurrentUser() admin: JwtPayload, @Param("id") id: string, @Body() { reason }: WriteOffDto) {
    return this.written("booking", await this.stuckPaymentService.writeOff("booking", admin.userId, id, reason));
  }

  /** The driver is not charged for the energy. A walk-in has no fee, so no money moves. */
  @ApiResult(HttpStatus.OK, WrittenOffDto)
  @RateLimit(WALK_IN_WRITE_OFFS)
  @Patch("walk-ins/:id/write-off")
  async writeOffWalkIn(@CurrentUser() admin: JwtPayload, @Param("id") id: string, @Body() { reason }: WriteOffDto) {
    return this.written("walk_in", await this.stuckPaymentService.writeOff("walk_in", admin.userId, id, reason));
  }

  private written(kind: SessionKind, session: PayableSession & { writtenOffAt?: Date }) {
    const { _id, status, writtenOffAt } = session;
    return success<WrittenOffDto>(STUCK_PAYMENT_MESSAGES.WRITTEN_OFF, { session: { id: _id.toString(), kind, status, ...(writtenOffAt ? { writtenOffAt: writtenOffAt.toISOString() } : {}) } });
  }
}
