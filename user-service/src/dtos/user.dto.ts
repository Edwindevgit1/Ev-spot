import type { OwnerStatus, Role } from "@/models/user/user.model";

// ---- requests ----
/** Fields a user may change on their own profile. Email, role and password have their own flows. */
export interface IUpdateProfileRequestDTO {
  name?: string;
  /** Empty string removes the number. Owners cannot remove it. */
  phone?: string;
}

/** Sent by the auth service when an emailed code is entered, or by the admin script. */
export interface ICreateAccountRequestDTO {
  name: string;
  email: string;
  phone?: string;
  role: Role;
}

// ---- responses ----
/** The signed-in person's own account. The same shape as the auth service's (auth-service/src/dtos/auth.dto.ts). */
export interface IUserResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: OwnerStatus;
  superAdmin?: boolean;
  /** False for a Google-only account that has not set one yet. Asked of the auth service. */
  hasPassword: boolean;
}

export interface IAuthResponseDTO {
  user: IUserResponseDTO;
}

/** An account as the other EV Spot services see it: everything but the credentials. */
export interface IAccountDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: OwnerStatus;
  blocked: boolean;
  superAdmin?: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface IAccountListResponseDTO {
  accounts: IAccountDTO[];
}

export interface IAccountResponseDTO {
  account: IAccountDTO;
  /** False when an account with this email already existed: it is returned unchanged. */
  created?: boolean;
}
