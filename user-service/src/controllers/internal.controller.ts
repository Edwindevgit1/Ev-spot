import type { NextResponse } from "next/server";
import { USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IAccountResponseDTO, ICreateAccountRequestDTO } from "@/dtos/user.dto";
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

  get = async (req: IHttpRequest): Promise<NextResponse> =>
    ResponseHelper.success<IAccountResponseDTO>(StatusCode.OK, USER_MESSAGES.ACCOUNT_FETCHED, { account: toAccountDTO(await this._accounts.get(req.params.id!)) });
}
