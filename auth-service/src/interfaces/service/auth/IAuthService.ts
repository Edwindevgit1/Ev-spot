import type {
  ILoginRequestDTO,
  ILoginServiceResult,
  IForgotPasswordRequestDTO,
  IRegisterRequestDTO,
  IRegisterResponseDTO,
  IRequestMeta,
  IResendCodeRequestDTO,
  IResetPasswordRequestDTO,
  ISetPasswordRequestDTO,
  IChangePasswordRequestDTO,
  IResetTokenResponseDTO,
  IVerifyResetCodeRequestDTO,
  IVerifyEmailRequestDTO,
} from "@/dtos/auth.dto";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "@/dtos/google.dto";
import type { IUser } from "@/models/user/user.model";

export interface IAuthService {
  /** Stores the sign-up as pending and emails a code. No account is created yet. Returns no session. */
  register(data: IRegisterRequestDTO): Promise<IRegisterResponseDTO>;
  /** Checks the 6-digit code. On success the account is created, verified, and can log in. Returns no session. */
  verifyEmail(data: IVerifyEmailRequestDTO): Promise<void>;
  /** Sends a new code. Silent for unknown or expired sign-ups, so nothing leaks. Throttled by the cooldown. */
  resendVerificationCode(data: IResendCodeRequestDTO): Promise<void>;
  login(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Only an account with the admin role gets a session. Anyone else sees INVALID_CREDENTIALS. */
  adminLogin(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Rotates the refresh token. A token reused outside the grace window revokes every session. */
  refreshToken(refreshToken: string, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Signs in with a Google account that already exists. Links Google to an existing account with the same email. */
  googleLogin(data: IGoogleLoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Google sign-up: stores a pending sign-up and emails a code. No account and no session until the code is entered. */
  googleSignUp(data: IGoogleSignUpRequestDTO): Promise<IRegisterResponseDTO>;
  /** Emails a reset code. Always succeeds from the caller's side, so it cannot be used to find accounts. */
  requestPasswordReset(data: IForgotPasswordRequestDTO): Promise<void>;
  /** Checks the reset code. On success returns a one-time token that allows exactly one password change. */
  verifyResetCode(data: IVerifyResetCodeRequestDTO): Promise<IResetTokenResponseDTO>;
  /** Saves the new password, ends every session, and uses up the reset. */
  resetPassword(data: IResetPasswordRequestDTO): Promise<void>;
  /** Signed in: emails a code to the account's own address. For a first password (Google) or a forgotten current one. */
  requestSetPassword(userId: string): Promise<void>;
  /** Checks that code and saves the new password. The session stays signed in. */
  setPassword(userId: string, data: ISetPasswordRequestDTO): Promise<void>;
  /** Needs the current password. The session stays signed in. */
  changePassword(userId: string, data: IChangePasswordRequestDTO): Promise<void>;
  logout(refreshToken: string | undefined): Promise<void>;
  /** Ends every session of an account, on every device. For the user service, when an admin blocks an account or removes admin rights. */
  revokeSessions(userId: string): Promise<void>;
  /** Whether the account has a password and a verified email. Null when it has no credentials here. */
  credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean } | null>;
  getMe(userId: string): Promise<IUser>;
  /** Re-reads the account, so a demoted admin loses access at once. */
  getAdminMe(userId: string): Promise<IUser>;
}
