import type {
  ILoginRequestDTO,
  ILoginServiceResult,
  IRegisterRequestDTO,
  IRegisterResponseDTO,
  IRequestMeta,
  IResendCodeRequestDTO,
  IVerifyEmailRequestDTO,
} from "../../../dtos/auth.dto.js";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "../../../dtos/google.dto.js";
import type { IUser } from "../../../models/user/user.model.js";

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
  logout(refreshToken: string | undefined): Promise<void>;
  getMe(userId: string): Promise<IUser>;
  /** Re-reads the account, so a demoted admin loses access at once. */
  getAdminMe(userId: string): Promise<IUser>;
}
