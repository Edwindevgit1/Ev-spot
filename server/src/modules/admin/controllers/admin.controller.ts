import type { Request, Response } from "express";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IUser } from "../../auth/models/user/user.model.js";
import type { IOwnerListResponseDTO, IOwnerResponseDTO, IOwnerResponseWrapperDTO, IUserListItemDTO, IUserListResponseDTO, IUserResponseWrapperDTO } from "../dtos/admin.dto.js";
import type { IAdminService } from "../interfaces/service/IAdminService.js";

const toOwnerDTO = (u: IUser): IOwnerResponseDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  ownerStatus: u.ownerStatus ?? "pending",
  blocked: !!u.blocked,
  createdAt: u.createdAt.toISOString(),
});

const toUserDTO = (u: IUser): IUserListItemDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  role: u.role,
  ...(u.ownerStatus ? { ownerStatus: u.ownerStatus } : {}),
  blocked: !!u.blocked,
  emailVerified: !!u.emailVerified,
  ...(u.superAdmin ? { superAdmin: true } : {}),
  createdAt: u.createdAt.toISOString(),
});

/** HTTP only. Every route sits behind authenticate + authorize("admin"). */
export class AdminController {
  constructor(private _admin: IAdminService) {}

  listOwners = catchAsync(async (_req: Request, res: Response): Promise<void> => {
    const owners = await this._admin.listOwners();
    ResponseHelper.success<IOwnerListResponseDTO>(res, StatusCode.OK, ADMIN_MESSAGES.OWNERS_FETCHED, { owners: owners.map(toOwnerDTO) });
  });

  listUsers = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const users = await this._admin.listUsers();
    ResponseHelper.success<IUserListResponseDTO>(res, StatusCode.OK, ADMIN_MESSAGES.USERS_FETCHED, { users: users.map(toUserDTO) });
  });

  blockUser = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.blockUser(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.USER_BLOCKED, { user: toUserDTO(user) });
  });

  unblockUser = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.unblockUser(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.USER_UNBLOCKED, { user: toUserDTO(user) });
  });

  getUser = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.getUser(String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.USER_FETCHED, { user: toUserDTO(user) });
  });

  makeAdmin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.makeAdmin(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.ADMIN_MADE, { user: toUserDTO(user) });
  });

  removeAdmin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.removeAdmin(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.ADMIN_REMOVED, { user: toUserDTO(user) });
  });

  blockAdmin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.blockAdmin(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.ADMIN_BLOCKED, { user: toUserDTO(user) });
  });

  unblockAdmin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._admin.unblockAdmin(String(req.user?.userId), String(req.params.id));
    ResponseHelper.success<IUserResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.ADMIN_UNBLOCKED, { user: toUserDTO(user) });
  });

  approveOwner = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const owner = await this._admin.approveOwner(String(req.params.id));
    ResponseHelper.success<IOwnerResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.OWNER_APPROVED, { owner: toOwnerDTO(owner) });
  });

  blockOwner = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const owner = await this._admin.blockOwner(String(req.params.id));
    ResponseHelper.success<IOwnerResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.OWNER_BLOCKED, { owner: toOwnerDTO(owner) });
  });

  unblockOwner = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const owner = await this._admin.unblockOwner(String(req.params.id));
    ResponseHelper.success<IOwnerResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.OWNER_UNBLOCKED, { owner: toOwnerDTO(owner) });
  });

  rejectOwner = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const owner = await this._admin.rejectOwner(String(req.params.id));
    ResponseHelper.success<IOwnerResponseWrapperDTO>(res, StatusCode.OK, ADMIN_MESSAGES.OWNER_REJECTED, { owner: toOwnerDTO(owner) });
  });
}
