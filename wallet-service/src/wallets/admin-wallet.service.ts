import { HttpStatus, Injectable } from "@nestjs/common";
import { ObjectId } from "bson";
import { ERROR_CODES } from "../constants/error-codes";
import { ADMIN_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { UserClient } from "../clients/user/user.client";
import { toTransactionDto } from "./wallet.mapper";
import type { AccountMoneyDto, LedgerDto } from "./dto/ledger.dto";
import type { LedgerQueryDto } from "./dto/ledger-query.dto";
import { WalletRepository } from "./infrastructure/persistence/wallet.repository";
import { totalsFrom } from "./wallet.service";

/** Rows per page of the ledger when the admin does not ask for a size. */
export const LEDGER_PAGE_SIZE = 50;

/** A cursor is the time and id of the last row on a page, so the next page starts just after it. */
const encodeCursor = (at: Date, id: ObjectId): string => Buffer.from(`${at.toISOString()}|${id.toString()}`).toString("base64url");

const decodeCursor = (cursor: string): { at: Date; id: ObjectId } => {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime()) || !id || !ObjectId.isValid(id)) throw new AppError(ADMIN_MESSAGES.LEDGER_CURSOR_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
  return { at, id: new ObjectId(id) };
};

/** Read-only views of the money, for the admin. Names and roles come from the user service. */
@Injectable()
export class AdminWalletService {
  constructor(
    private readonly walletRepository: WalletRepository,
    private readonly userClient: UserClient,
  ) {}

  /**
   * Every payment on the platform, newest first: money in and out of driver and owner wallets, and plan payments. Filters by
   * type and direction. Also the lifetime totals over the whole platform, not just this page.
   */
  async ledger(query: LedgerQueryDto): Promise<LedgerDto> {
    const limit = query.limit ?? LEDGER_PAGE_SIZE;
    const before = query.cursor ? decodeCursor(query.cursor) : undefined;
    const filter = { ...(query.type ? { type: query.type } : {}), ...(query.direction ? { direction: query.direction } : {}) };
    const byNumber = query.page !== undefined;
    const [rows, totalCount, byType] = await Promise.all([
      byNumber ? this.walletRepository.listLedgerPage(filter, (query.page! - 1) * limit, limit) : this.walletRepository.listLedger(filter, before, limit),
      this.walletRepository.countLedger(filter),
      this.walletRepository.platformTotalsByType(),
    ]);
    // A page by number reads exactly one page; a cursor read asks for one extra row to learn whether there is a next page.
    const page = byNumber ? rows : rows.slice(0, limit);
    const last = page[page.length - 1];
    const accounts = await this.userClient.accounts([...new Set(page.map((t) => t.userId.toString()))]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return {
      totals: totalsFrom(byType),
      transactions: page.map((t) => {
        const account = byId.get(t.userId.toString());
        return { ...toTransactionDto(t), user: account ? { id: account.id, name: account.name, role: account.role } : null };
      }),
      totalCount,
      nextCursor: !byNumber && rows.length > limit && last ? encodeCursor(last.createdAt, last._id) : null,
    };
  }

  /** One account's balance, totals and latest transactions. */
  async transactions(userId: string): Promise<AccountMoneyDto> {
    // 404 for an account that does not exist, rather than an empty wallet.
    if (!ObjectId.isValid(userId) || !(await this.userClient.account(userId))) {
      throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    const [balancePaise, byType, transactions] = await Promise.all([
      this.walletRepository.balanceOf(userId),
      this.walletRepository.totalsByType(userId),
      this.walletRepository.listTransactions(userId, 200),
    ]);
    return { balancePaise, totals: totalsFrom(byType), transactions: transactions.map(toTransactionDto) };
  }
}
