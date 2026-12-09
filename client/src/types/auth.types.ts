export type Role = "user" | "owner" | "admin";

/** Matches the server's user response DTO (dtos/auth.dto.ts). */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: "pending" | "approved" | "rejected";
  /** Present (true) only for a super admin, who manages other admins. */
  superAdmin?: boolean;
  /** False for a Google-only account that has not set a password yet. */
  hasPassword: boolean;
}

export interface LoginData {
  email: string;
  password: string;
}

/** Every service answers { success, message, data } or { success:false, message, code?, errors? }. */
export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data?: T;
  code?: string;
  errors?: Record<string, string>;
}

export interface AuthResponseData {
  user: AuthUser;
}

/** Sign-up returns no session. The account waits for the 6-digit code sent to this email. */
export interface SignupResult {
  email: string;
}

export interface SignupData {
  name: string;
  email: string;
  password: string;
  /** Required for owners. */
  phone?: string;
  /** Admin accounts are never self-service. */
  role: Exclude<Role, "admin">;
}
