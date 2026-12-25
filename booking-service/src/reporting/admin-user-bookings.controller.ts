import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { BookingListDto } from "../bookings/dto/booking.dto";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import { toBookingDto } from "../bookings/mappers/booking.mapper";
import { UserClient } from "../clients/user/user.client";
import { ERROR_CODES } from "../constants/error-codes";
import { ADMIN_MESSAGES } from "../constants/messages";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AppError } from "../utils/app-error";
import { isId } from "../utils/object-id";

@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/users")
export class AdminUserBookingsController {
  constructor(
    private readonly userClient: UserClient,
    private readonly bookingRepository: BookingRepository,
  ) {}

  /** One driver's bookings, read only. */
  @ApiResult(HttpStatus.OK, BookingListDto)
  @Get(":id/bookings")
  async list(@Param("id") userId: string) {
    // 404 for an account that does not exist, rather than an empty list.
    if (!isId(userId) || !(await this.userClient.account(userId))) {
      throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    const bookings = await this.bookingRepository.listByUser(userId);
    return success<BookingListDto>(ADMIN_MESSAGES.ACTIVITY_FETCHED, { bookings: bookings.map(toBookingDto) });
  }
}
