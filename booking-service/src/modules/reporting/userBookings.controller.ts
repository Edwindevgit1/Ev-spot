import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";
import { toBookingDTO } from "@/modules/booking/mappers/booking.mapper";
import type { BookingRepository } from "@/modules/booking/repositories/booking.repository";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { ADMIN_MESSAGES } from "@/shared/constants/messages";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import { ResponseHelper } from "@/utils/ResponseHelper";
import mongoose from "mongoose";

/** For an admin: one driver's bookings, read only. */
export class UserBookingsController {
  constructor(
    private _users: Pick<IUserServiceClient, "account">,
    private _bookings: Pick<BookingRepository, "listByUser">,
  ) {}

  list = async (req: IHttpRequest) => {
    const userId = req.params.id!;
    // 404 for an account that does not exist, rather than an empty list.
    if (!mongoose.isValidObjectId(userId) || !(await this._users.account(userId))) {
      throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    const bookings = await this._bookings.listByUser(userId);
    return ResponseHelper.success(StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, { bookings: bookings.map((b) => toBookingDTO(b)) });
  };
}
