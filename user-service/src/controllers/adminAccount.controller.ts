import type { NextResponse } from "next/server";
import { ADMIN_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IOwnerListResponseDTO, IOwnerResponseWrapperDTO, IUserListResponseDTO, IUserResponseWrapperDTO } from "@/dtos/admin.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAdminAccountService } from "@/interfaces/service/admin/IAdminAccountService";
import { toOwnerDTO, toUserListItemDTO } from "@/mappers/user.mapper";
import type { IUser } from "@/models/user/user.model";
import { ResponseHelper } from "@/utils/ResponseHelper";

type Action = (actorId: string, id: string) => Promise<IUser>;

/** HTTP only. Every route sits behind authenticate and the admin role. */
export class AdminAccountController {
  constructor(private _admin: IAdminAccountService) {}

  listOwners = async (): Promise<NextResponse> =>
    ResponseHelper.success<IOwnerListResponseDTO>(StatusCode.OK, ADMIN_MESSAGES.OWNERS_FETCHED, { owners: (await this._admin.listOwners()).map(toOwnerDTO) });

  listUsers = async (): Promise<NextResponse> =>
    ResponseHelper.success<IUserListResponseDTO>(StatusCode.OK, ADMIN_MESSAGES.USERS_FETCHED, { users: (await this._admin.listUsers()).map(toUserListItemDTO) });

  getUser = async (req: IHttpRequest): Promise<NextResponse> =>
    ResponseHelper.success<IUserResponseWrapperDTO>(StatusCode.OK, ADMIN_MESSAGES.USER_FETCHED, { user: toUserListItemDTO(await this._admin.getUser(req.params.id!)) });

  blockUser = this.userAction((a, id) => this._admin.blockUser(a, id), ADMIN_MESSAGES.USER_BLOCKED);
  unblockUser = this.userAction((a, id) => this._admin.unblockUser(a, id), ADMIN_MESSAGES.USER_UNBLOCKED);
  makeAdmin = this.userAction((a, id) => this._admin.makeAdmin(a, id), ADMIN_MESSAGES.ADMIN_MADE);
  removeAdmin = this.userAction((a, id) => this._admin.removeAdmin(a, id), ADMIN_MESSAGES.ADMIN_REMOVED);
  blockAdmin = this.userAction((a, id) => this._admin.blockAdmin(a, id), ADMIN_MESSAGES.ADMIN_BLOCKED);
  unblockAdmin = this.userAction((a, id) => this._admin.unblockAdmin(a, id), ADMIN_MESSAGES.ADMIN_UNBLOCKED);

  approveOwner = this.ownerAction((_a, id) => this._admin.approveOwner(id), ADMIN_MESSAGES.OWNER_APPROVED);
  rejectOwner = this.ownerAction((_a, id) => this._admin.rejectOwner(id), ADMIN_MESSAGES.OWNER_REJECTED);
  blockOwner = this.ownerAction((_a, id) => this._admin.blockOwner(id), ADMIN_MESSAGES.OWNER_BLOCKED);
  unblockOwner = this.ownerAction((_a, id) => this._admin.unblockOwner(id), ADMIN_MESSAGES.OWNER_UNBLOCKED);

  private userAction(action: Action, message: string) {
    return async (req: IHttpRequest): Promise<NextResponse> =>
      ResponseHelper.success<IUserResponseWrapperDTO>(StatusCode.OK, message, { user: toUserListItemDTO(await action(req.user!.userId, req.params.id!)) });
  }

  private ownerAction(action: Action, message: string) {
    return async (req: IHttpRequest): Promise<NextResponse> =>
      ResponseHelper.success<IOwnerResponseWrapperDTO>(StatusCode.OK, message, { owner: toOwnerDTO(await action(req.user!.userId, req.params.id!)) });
  }
}
