import mongoose from "mongoose";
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
import { toTransactionDTO } from "../../wallet/mappers/wallet.mapper.js";
import type { WalletTxnType } from "../../wallet/models/wallet.model.js";
import type { IAdminLedgerResponseDTO } from "../dtos/adminLedger.dto.js";

/** Rows per page of the ledger when the admin does not ask for a size. */
export const LEDGER_PAGE_SIZE = 50;

export interface LedgerQuery {
  type?: WalletTxnType;
  direction?: "credit" | "debit";
  /** The page size, 1 to 100. */
  limit?: number;
  /** The `nextCursor` from the previous page. */
  cursor?: string;
  /** A page by number, 1 is the newest. Wins over `cursor`. */
  page?: number;
}

/** A cursor is the time and id of the last row on a page, so the next page starts just after it. */
const encodeCursor = (at: Date, id: mongoose.Types.ObjectId): string => Buffer.from(`${at.toISOString()}|${id.toString()}`).toString("base64url");

const decodeCursor = (cursor: string): { at: Date; id: mongoose.Types.ObjectId } => {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime()) || !id || !mongoose.isValidObjectId(id)) throw new AppError(ADMIN_MESSAGES.LEDGER_CURSOR_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
  return { at, id: new mongoose.Types.ObjectId(id) };
};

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

  /**
   * Every payment on the platform, newest first: money in and out of driver and owner wallets, and plan payments. Filters by
   * type and direction. Also the lifetime totals over the whole platform, not just this page.
   */
  async ledger(query: LedgerQuery): Promise<IAdminLedgerResponseDTO> {
    const limit = query.limit ?? LEDGER_PAGE_SIZE;
    const before = query.cursor ? decodeCursor(query.cursor) : undefined;
    const filter = { ...(query.type ? { type: query.type } : {}), ...(query.direction ? { direction: query.direction } : {}) };
    const byNumber = query.page !== undefined;
    const [rows, totalCount, byType] = await Promise.all([
      byNumber ? this._wallet.listLedgerPage(filter, (query.page! - 1) * limit, limit) : this._wallet.listLedger(filter, before, limit),
      this._wallet.countLedger(filter),
      this._wallet.platformTotalsByType(),
    ]);
    // A page by number reads exactly one page; a cursor read asks for one extra row to learn whether there is a next page.
    const page = byNumber ? rows : rows.slice(0, limit);
    const last = page[page.length - 1];
    const accounts = await this._users.listNames([...new Set(page.map((t) => t.userId.toString()))]);
    const byId = new Map(accounts.map((u) => [u._id.toString(), u]));
    return {
      totals: totalsFrom(byType),
      transactions: page.map((t) => {
        const account = byId.get(t.userId.toString());
        return { ...toTransactionDTO(t), user: account ? { id: account._id.toString(), name: account.name, role: account.role } : null };
      }),
      totalCount,
      nextCursor: !byNumber && rows.length > limit && last ? encodeCursor(last.createdAt, last._id) : null,
    };
  }

  async transactions(userId: string): Promise<{ balancePaise: number; totals: WalletTotals; transactions: IWalletTransaction[] }> {
    await this.assertUser(userId);
    const [balancePaise, byType, transactions] = await Promise.all([this._wallet.balanceOf(userId), this._wallet.totalsByType(userId), this._wallet.listTransactions(userId, 200)]);
    return { balancePaise, totals: totalsFrom(byType), transactions };
  }
}
