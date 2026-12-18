import type { NextResponse } from "next/server";
import { ERROR_CODES } from "@/constants/errorCodes";
import { StatusCode } from "@/constants/statusCode";
import type { ICredentialsResponseDTO } from "@/dtos/account.dto";
import type { IRevokeSessionsRequestDTO } from "@/dtos/internal.dto";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAuthService } from "@/interfaces/service/auth/IAuthService";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** Calls from the other EV Spot services. Guarded by the internal service key, not by a session. */
export class InternalController {
  constructor(private _authService: IAuthService) {}

  revokeSessions = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.revokeSessions((req.body as IRevokeSessionsRequestDTO).userId);
    return ResponseHelper.success(StatusCode.OK, "Sessions ended.");
  };

  /** Whether an account has a password and a verified email. For the user service (profiles, making an admin). */
  credentials = async (req: IHttpRequest): Promise<NextResponse> => {
    const found = await this._authService.credentials(req.params.id!);
    if (!found) throw new AppError("No credentials for this account.", StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return ResponseHelper.success<ICredentialsResponseDTO>(StatusCode.OK, "Credentials fetched.", found);
  };
}
