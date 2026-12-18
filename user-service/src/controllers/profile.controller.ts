import type { NextResponse } from "next/server";
import { USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IAuthResponseDTO, IUpdateProfileRequestDTO } from "@/dtos/user.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IProfileService } from "@/interfaces/service/user/IProfileService";
import { toUserResponseDTO } from "@/mappers/user.mapper";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** HTTP only. Every route sits behind authenticate, so req.user is always set. */
export class ProfileController {
  constructor(private _profiles: IProfileService) {}

  get = async (req: IHttpRequest): Promise<NextResponse> => {
    const { user, hasPassword } = await this._profiles.getProfile(req.user!.userId);
    return ResponseHelper.success<IAuthResponseDTO>(StatusCode.OK, USER_MESSAGES.PROFILE_FETCHED, { user: toUserResponseDTO(user, hasPassword) });
  };

  update = async (req: IHttpRequest): Promise<NextResponse> => {
    const { user, hasPassword } = await this._profiles.updateProfile(req.user!.userId, req.body as IUpdateProfileRequestDTO);
    return ResponseHelper.success<IAuthResponseDTO>(StatusCode.OK, USER_MESSAGES.PROFILE_UPDATED, { user: toUserResponseDTO(user, hasPassword) });
  };
}
