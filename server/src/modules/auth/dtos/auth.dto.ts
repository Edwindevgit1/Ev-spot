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

export interface IVerifyEmailRequestDTO {
  email: string;
  /** The 6-digit code from the email. */
  code: string;
}

export interface IResendCodeRequestDTO {
  email: string;
}

export interface IForgotPasswordRequestDTO {
  email: string;
}

export interface IVerifyResetCodeRequestDTO {
  email: string;
  /** The 6-digit code from the reset email. */
  code: string;
}

export interface IResetPasswordRequestDTO {
  email: string;
  /** The one-time token returned when the code was verified. */
  resetToken: string;
  password: string;
}

/** Signed-in Google user choosing a first password. The code was emailed by the set-password code step. */
export interface ISetPasswordRequestDTO {
  code: string;
  password: string;
}

/** Signed-in user changing a password they already have. */
export interface IChangePasswordRequestDTO {
  currentPassword: string;
  newPassword: string;
}

/** Returned once the reset code is right. The client sends it back with the new password. */
export interface IResetTokenResponseDTO {
  resetToken: string;
}

// ---- response DTOs (what the API returns) ----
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

/** Sign-up returns no session: the account is unverified until the code is entered. */
export interface IRegisterResponseDTO {
  email: string;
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
