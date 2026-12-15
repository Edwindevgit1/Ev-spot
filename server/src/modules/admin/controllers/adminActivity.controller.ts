import type { Request, Response } from "express";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import { toCarDTO } from "../../car/mappers/car.mapper.js";
import { toBookingDTO } from "../../booking/mappers/booking.mapper.js";
import { toTransactionDTO } from "../../wallet/mappers/wallet.mapper.js";
import type { WalletTxnType } from "../../wallet/models/wallet.model.js";
import type { AdminActivityService } from "../services/adminActivity.service.js";

export class AdminActivityController {
  constructor(private _activity: AdminActivityService) {}

  cars = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const cars = await this._activity.cars(String(req.params.id));
    ResponseHelper.success(res, StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, { cars: cars.map(toCarDTO) });
  });

  bookings = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const bookings = await this._activity.bookings(String(req.params.id));
    ResponseHelper.success(res, StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, { bookings: bookings.map((b) => toBookingDTO(b)) });
  });

  /** Every payment on the platform, newest first. The query is checked by ledgerQuerySchema before this runs. */
  ledger = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const q = req.query as Record<string, string | undefined>;
    const page = await this._activity.ledger({
      type: q.type as WalletTxnType | undefined,
      direction: q.direction as "credit" | "debit" | undefined,
      limit: q.limit ? Number(q.limit) : undefined,
      cursor: q.cursor,
      page: q.page ? Number(q.page) : undefined,
    });
    ResponseHelper.success(res, StatusCode.OK, ADMIN_MESSAGES.LEDGER_FETCHED, page);
  });

  transactions = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { balancePaise, totals, transactions } = await this._activity.transactions(String(req.params.id));
    ResponseHelper.success(res, StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, {
      balancePaise,
      totals,
      transactions: transactions.map(toTransactionDTO),
    });
  });
}
