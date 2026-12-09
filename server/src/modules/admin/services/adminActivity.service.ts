import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ICar } from "../../car/models/car.model.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import type { IBooking } from "../../booking/models/booking.model.js";
import type { BookingRepository } from "../../booking/repositories/booking.repository.js";
import type { IWalletTransaction } from "../../wallet/models/wallet.model.js";
import type { WalletRepository } from "../../wallet/repositories/wallet.repository.js";
import { totalsFrom, type WalletTotals } from "../../wallet/services/wallet.service.js";
import type { IAdminUserRepository } from "../interfaces/repository/IAdminUserRepository.js";

/** Read-only views of one driver's cars, bookings and wallet, for the admin. */
export class AdminActivityService {
  constructor(
    private _users: IAdminUserRepository,
    private _cars: CarRepository,
    private _bookings: BookingRepository,
    private _wallet: WalletRepository,
  ) {}

  private async assertUser(userId: string): Promise<void> {
    if (!(await this._users.findDetails(userId))) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
  }

  async cars(userId: string): Promise<ICar[]> {
    await this.assertUser(userId);
    return await this._cars.listByUser(userId);
  }

  async bookings(userId: string): Promise<IBooking[]> {
    await this.assertUser(userId);
    return await this._bookings.listByUser(userId);
  }

  async transactions(userId: string): Promise<{ balancePaise: number; totals: WalletTotals; transactions: IWalletTransaction[] }> {
    await this.assertUser(userId);
    const [balancePaise, byType, transactions] = await Promise.all([
      this._wallet.balanceOf(userId),
      this._wallet.totalsByType(userId),
      this._wallet.listTransactions(userId, 200),
    ]);
    return { balancePaise, totals: totalsFrom(byType), transactions };
  }
}
