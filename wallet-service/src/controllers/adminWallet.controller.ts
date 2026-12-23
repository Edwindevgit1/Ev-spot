import type { NextResponse } from "next/server";
import { ERROR_CODES } from "../constants/errorCodes";
import { ADMIN_MESSAGES, COMMON_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import { AppError } from "../errors/AppError";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { AdminWalletService } from "../services/admin/adminWallet.service";
import { ResponseHelper } from "../utils/ResponseHelper";
import { ledgerQuery } from "../validations/adminLedger.validations";

export class AdminWalletController {
  constructor(private _admin: AdminWalletService) {}

  ledger = async (req: IHttpRequest): Promise<NextResponse> => {
    const parsed = ledgerQuery.safeParse(Object.fromEntries(req.query));
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? "form")] ??= issue.message;
      throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, fields);
    }
    return ResponseHelper.success(StatusCode.OK, ADMIN_MESSAGES.LEDGER_FETCHED, await this._admin.ledger(parsed.data));
  };

  transactions = async (req: IHttpRequest): Promise<NextResponse> => ResponseHelper.success(StatusCode.OK, ADMIN_MESSAGES.ACTIVITY_FETCHED, await this._admin.transactions(req.params.id!));
}
