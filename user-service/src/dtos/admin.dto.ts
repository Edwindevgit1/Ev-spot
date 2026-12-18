import type { OwnerStatus, Role } from "@/models/user/user.model";

export interface IOwnerResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: OwnerStatus;
  blocked: boolean;
  createdAt: string;
}

export interface IOwnerListResponseDTO {
  owners: IOwnerResponseDTO[];
}

export interface IUserListItemDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: OwnerStatus;
  blocked: boolean;
  emailVerified: boolean;
  /** Present (true) only for a super admin. */
  superAdmin?: boolean;
  createdAt: string;
}

export interface IUserListResponseDTO {
  users: IUserListItemDTO[];
}

export interface IUserResponseWrapperDTO {
  user: IUserListItemDTO;
}

export interface IOwnerResponseWrapperDTO {
  owner: IOwnerResponseDTO;
}
