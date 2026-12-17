import type { NextResponse } from "next/server";
import { StatusCode } from "@/constants/statusCode";
import type { IRevokeSessionsRequestDTO } from "@/dtos/internal.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAuthService } from "@/interfaces/service/auth/IAuthService";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** Calls from the EV Spot server. Guarded by the internal service key, not by a session. */
export class InternalController {
  constructor(private _authService: IAuthService) {}

  revokeSessions = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.revokeSessions((req.body as IRevokeSessionsRequestDTO).userId);
    return ResponseHelper.success(StatusCode.OK, "Sessions ended.");
  };
}
