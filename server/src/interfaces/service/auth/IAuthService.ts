import type { ILoginRequestDTO, ILoginServiceResult, IRegisterRequestDTO, IRequestMeta } from "../../../dtos/auth.dto.js";
import type { IUser } from "../../../models/user/user.model.js";

export interface IAuthService {
  register(data: IRegisterRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  login(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Only an account with the admin role gets a session. Anyone else sees INVALID_CREDENTIALS. */
  adminLogin(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult>;
  /** Rotates the refresh token. A token reused outside the grace window revokes every session. */
  refreshToken(refreshToken: string, meta: IRequestMeta): Promise<ILoginServiceResult>;
  logout(refreshToken: string | undefined): Promise<void>;
  getMe(userId: string): Promise<IUser>;
  /** Re-reads the account, so a demoted admin loses access at once. */
  getAdminMe(userId: string): Promise<IUser>;
}
