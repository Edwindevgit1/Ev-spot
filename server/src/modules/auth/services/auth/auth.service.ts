import { AUTH_MESSAGES } from "../../../../shared/constants/messages.js";
import { ERROR_CODES } from "../../../../shared/constants/errorCodes.js";
import { StatusCode } from "../../../../shared/constants/statusCode.js";
import type { ILoginRequestDTO, ILoginServiceResult, IRegisterRequestDTO, IRequestMeta } from "../../dtos/auth.dto.js";
import { AppError } from "../../../../shared/errors/AppError.js";
import type { ISessionRepository } from "../../interfaces/repository/ISessionRepository.js";
import type { IUserRepository } from "../../interfaces/repository/IUserRepository.js";
import type { IAuthService } from "../../interfaces/service/auth/IAuthService.js";
import type { IPasswordHasher } from "../../interfaces/service/auth/IPasswordHasher.js";
import type { ITokenService } from "../../interfaces/service/auth/ITokenService.js";
import type { IUser, Role } from "../../models/user/user.model.js";

/** Two tabs may refresh at once. Inside this window a reused token is not treated as theft. */
const REUSE_GRACE_MS = 10_000;

export class AuthService implements IAuthService {
  constructor(
    private _userRepository: IUserRepository,
    private _sessionRepository: ISessionRepository,
    private _tokenService: ITokenService,
    private _passwordHasher: IPasswordHasher,
    /** How long a refresh session lives. From config (REFRESH_TTL_DAYS). */
    private _refreshExpiresInDays: number,
  ) {}

  async register(data: IRegisterRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    const { name, email, password, role, phone } = data;

    if (await this._userRepository.existsByEmail(email)) throw this.emailTaken();

    const passwordHash = await this._passwordHasher.hash(password);
    let user: IUser;
    try {
      user = await this._userRepository.create({
        name,
        email,
        ...(phone ? { phone } : {}),
        passwordHash,
        role,
        ownerStatus: role === "owner" ? "pending" : undefined,
      });
    } catch (e) {
      // Two signups racing past the check above: the unique index decides.
      if (typeof e === "object" && e && "code" in e && e.code === 11000) throw this.emailTaken();
      throw e;
    }
    return this.issueSession(user, meta);
  }

  async login(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    return this.authenticate(data, meta);
  }

  async adminLogin(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    return this.authenticate(data, meta, "admin");
  }

  async refreshToken(refreshToken: string, meta: IRequestMeta): Promise<ILoginServiceResult> {
    const session = await this._sessionRepository.findByTokenHash(this._tokenService.hashRefreshToken(refreshToken));
    if (!session) throw this.refreshFailed();

    if (session.revokedAt) {
      // An old token showing up again after rotation means it was copied. End every session.
      if (Date.now() - session.revokedAt.getTime() > REUSE_GRACE_MS) {
        await this._sessionRepository.revokeAllForUser(session.userId.toString());
      }
      throw this.refreshFailed();
    }
    if (session.expiresAt.getTime() <= Date.now()) throw this.refreshFailed();

    const user = await this._userRepository.findById(session.userId.toString());
    if (!user) throw this.refreshFailed();

    // Atomic: if another request already rotated this token, this one loses.
    if (!(await this._sessionRepository.revokeById(session._id.toString()))) throw this.refreshFailed();

    return this.issueSession(user, meta);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this._sessionRepository.revokeByTokenHash(this._tokenService.hashRefreshToken(refreshToken));
  }

  async getMe(userId: string): Promise<IUser> {
    const user = await this._userRepository.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    return user;
  }

  async getAdminMe(userId: string): Promise<IUser> {
    const user = await this.getMe(userId);
    if (user.role !== "admin") throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return user;
  }

  // ---- private ----

  /**
   * Shared by login and adminLogin. With `onlyRole`, an account of any other role is treated exactly
   * like a wrong password: same message, no session. Nothing reveals whether the email exists.
   */
  private async authenticate(data: ILoginRequestDTO, meta: IRequestMeta, onlyRole?: Role): Promise<ILoginServiceResult> {
    const user = await this._userRepository.findByEmailWithPassword(data.email);
    const ok = await this._passwordHasher.compare(data.password, user?.passwordHash);
    if (!user || !ok || (onlyRole && user.role !== onlyRole)) {
      throw new AppError(AUTH_MESSAGES.INVALID_CREDENTIALS, StatusCode.UNAUTHORIZED, ERROR_CODES.INVALID_CREDENTIALS);
    }
    return this.issueSession(user, meta);
  }

  private async issueSession(user: IUser, meta: IRequestMeta): Promise<ILoginServiceResult> {
    const refreshToken = this._tokenService.generateRefreshToken();
    await this._sessionRepository.create({
      userId: user._id,
      tokenHash: this._tokenService.hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + this._refreshExpiresInDays * 86_400_000),
      userAgent: meta.userAgent?.slice(0, 300),
    });
    const accessToken = this._tokenService.generateAccessToken({ userId: user._id.toString(), role: user.role });
    return { user, accessToken, refreshToken };
  }

  private emailTaken(): AppError {
    return new AppError(AUTH_MESSAGES.EMAIL_ALREADY_EXISTS, StatusCode.CONFLICT, ERROR_CODES.EMAIL_TAKEN, {
      email: AUTH_MESSAGES.EMAIL_ALREADY_EXISTS,
    });
  }

  private refreshFailed(): AppError {
    return new AppError(AUTH_MESSAGES.REFRESH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
  }
}
