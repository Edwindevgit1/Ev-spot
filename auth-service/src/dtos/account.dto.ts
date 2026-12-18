import type { Role } from "@/models/user/user.model";

/** An account as the user service returns it (user-service/src/dtos/user.dto.ts, IAccountDTO). */
export interface IAccountDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  blocked: boolean;
  superAdmin?: boolean;
  emailVerified: boolean;
  createdAt: string;
}

/** What this service sends to create one. */
export interface ICreateAccountDTO {
  name: string;
  email: string;
  phone?: string;
  role: Role;
}

export interface ICredentialsResponseDTO {
  hasPassword: boolean;
  emailVerified: boolean;
}
