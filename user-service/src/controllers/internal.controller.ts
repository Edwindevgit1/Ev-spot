import type { NextResponse } from "next/server";
import { USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IAccountListResponseDTO, IAccountResponseDTO, ICreateAccountRequestDTO } from "@/dtos/user.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAccountService } from "@/interfaces/service/user/IAccountService";
import { toAccountDTO } from "@/mappers/user.mapper";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** Calls from the other EV Spot services. Guarded by the internal service key, not by a session. */
export class InternalController {
  constructor(private _accounts: IAccountService) {}

  create = async (req: IHttpRequest): Promise<NextResponse> => {
    const { user, created } = await this._accounts.create(req.body as ICreateAccountRequestDTO);
    return ResponseHelper.success<IAccountResponseDTO>(created ? StatusCode.CREATED : StatusCode.OK, USER_MESSAGES.ACCOUNT_CREATED, { account: toAccountDTO(user), created });
  };

  /** ?ids=a,b,c: several accounts at once, for a list that shows who each row belongs to. ?role=owner: every station owner. */
  getMany = async (req: IHttpRequest): Promise<NextResponse> => {
    const ids = (req.query.get("ids") ?? "").split(",").filter(Boolean);
    const users = req.query.get("role") === "owner" ? await this._accounts.listOwners() : await this._accounts.getMany(ids);
    return ResponseHelper.success<IAccountListResponseDTO>(StatusCode.OK, USER_MESSAGES.ACCOUNTS_FETCHED, { accounts: users.map(toAccountDTO) });
  };

  /** ?since=<ISO time>: the account figures for the admin dashboard. */
  overview = async (req: IHttpRequest): Promise<NextResponse> => {
    const since = new Date(req.query.get("since") ?? "");
    const { drivers, owners, newDrivers, recent } = await this._accounts.overview(Number.isNaN(since.getTime()) ? new Date() : since);
    return ResponseHelper.success(StatusCode.OK, USER_MESSAGES.ACCOUNTS_FETCHED, { drivers, owners, newDrivers, recent: recent.map(toAccountDTO) });
  };

  get = async (req: IHttpRequest): Promise<NextResponse> =>
    ResponseHelper.success<IAccountResponseDTO>(StatusCode.OK, USER_MESSAGES.ACCOUNT_FETCHED, { account: toAccountDTO(await this._accounts.get(req.params.id!)) });
}
