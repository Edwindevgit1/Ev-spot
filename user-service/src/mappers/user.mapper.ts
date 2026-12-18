import type { IOwnerResponseDTO, IUserListItemDTO } from "@/dtos/admin.dto";
import type { IAccountDTO, IUserResponseDTO } from "@/dtos/user.dto";
import type { IUser } from "@/models/user/user.model";

/** Controllers never return Mongoose documents. They return DTOs, so no field leaks by accident. */
export const toUserResponseDTO = (user: IUser, hasPassword: boolean): IUserResponseDTO => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  ...(user.phone ? { phone: user.phone } : {}),
  role: user.role,
  ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}),
  ...(user.superAdmin ? { superAdmin: true } : {}),
  hasPassword,
});

export const toAccountDTO = (u: IUser): IAccountDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  role: u.role,
  ...(u.ownerStatus ? { ownerStatus: u.ownerStatus } : {}),
  blocked: !!u.blocked,
  ...(u.superAdmin ? { superAdmin: true } : {}),
  emailVerified: !!u.emailVerified,
  createdAt: u.createdAt.toISOString(),
});

export const toOwnerDTO = (u: IUser): IOwnerResponseDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  ownerStatus: u.ownerStatus ?? "pending",
  blocked: !!u.blocked,
  createdAt: u.createdAt.toISOString(),
});

export const toUserListItemDTO = (u: IUser): IUserListItemDTO => ({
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
