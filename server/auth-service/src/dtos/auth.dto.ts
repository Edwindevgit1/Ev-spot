import type { IUser, Role } from "../models/user/user.model.js";

// ---- request DTOs (what the API accepts) ----
export interface IRegisterRequestDTO {
  name: string;
  email: string;
  password: string;
  /** Required when role is owner. */
  phone?: string;
  /** Admin accounts are never self-service. */
  role: Exclude<Role, "admin">;
}

export interface ILoginRequestDTO {
  email: string;
  password: string;
}

// ---- response DTOs (what the API returns) ----
export interface IUserResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved";
}

export interface IAuthResponseDTO {
  user: IUserResponseDTO;
}

// ---- internal ----
export interface IRequestMeta {
  userAgent?: string;
}

/** What the service hands the controller. Tokens become httpOnly cookies there, never JSON. */
export interface ILoginServiceResult {
  user: IUser;
  accessToken: string;
  refreshToken: string;
}
