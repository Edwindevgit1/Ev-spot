export type Role = "user" | "owner" | "admin";

/** Matches the auth-service user DTO. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  ownerStatus?: "pending" | "approved";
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
