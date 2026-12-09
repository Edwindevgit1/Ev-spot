export interface IOwnerResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved" | "rejected";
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
  role: "user" | "owner" | "admin";
  ownerStatus?: "pending" | "approved" | "rejected";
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
