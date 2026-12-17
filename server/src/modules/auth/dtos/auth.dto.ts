import type { Role } from "../models/user/user.model.js";

/** An account as the API returns it. The auth service returns the same shape (auth-service/src/dtos/auth.dto.ts). */
export interface IUserResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  /** Present (true) only for a super admin. */
  superAdmin?: boolean;
  /** False for a Google-only account that has not set one yet. The profile offers to set it. */
  hasPassword: boolean;
}

export interface IAuthResponseDTO {
  user: IUserResponseDTO;
}
