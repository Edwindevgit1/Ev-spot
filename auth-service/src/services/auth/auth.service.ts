import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { AUTH_MESSAGES } from "@/constants/messages";
import { ERROR_CODES } from "@/constants/errorCodes";
import { StatusCode } from "@/constants/statusCode";
import { Logger } from "@/utils/logger";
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
import { AppError } from "@/errors/AppError";
import type { ISessionRepository } from "@/interfaces/repository/ISessionRepository";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IAuthService } from "@/interfaces/service/auth/IAuthService";
import type { IOtpService } from "@/interfaces/service/auth/IOtpService";
import type { IPasswordHasher } from "@/interfaces/service/auth/IPasswordHasher";
import type { ITokenService } from "@/interfaces/service/auth/ITokenService";
import { Credentials } from "@/models/credentials/credentials.model";
import { type IUser, type Role } from "@/models/user/user.model";
import { OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, OTP_TTL_MINUTES } from "@/services/auth/otp.service";
import { type IMailer, passwordResetMail, verificationCodeMail } from "@/services/email";
import type { IPasswordResetRepository } from "@/interfaces/repository/IPasswordResetRepository";
import type { IPendingSignupRepository } from "@/interfaces/repository/IPendingSignupRepository";
import type { IGoogleVerifier } from "@/interfaces/service/auth/IGoogleVerifier";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "@/dtos/google.dto";
import type { IPendingSignupOtp } from "@/models/pendingSignup/pendingSignup.model";

/** Two tabs may refresh at once. Inside this window a reused token is not treated as theft. */
const REUSE_GRACE_MS = 10_000;
/** An unfinished sign-up (no code entered) is purged after this long. The user can sign up again. */
const PENDING_SIGNUP_TTL_MS = 24 * 60 * 60_000;
/** After the reset code is verified, the user has this long to choose the new password. */
const RESET_TOKEN_TTL_MS = 10 * 60_000;
/** A reset row is purged this long after its last code, used or not. */
const RESET_TTL_MS = 60 * 60_000;

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Emails are stored and matched in lowercase, so "Driver@X" and "driver@x" are the same sign-up. */
const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export class AuthService implements IAuthService {
  constructor(
    private _userRepository: IUserRepository,
    private _pendingSignupRepository: IPendingSignupRepository,
    private _passwordResetRepository: IPasswordResetRepository,
    private _sessionRepository: ISessionRepository,
    private _tokenService: ITokenService,
    private _passwordHasher: IPasswordHasher,
    private _otpService: IOtpService,
    private _mailer: IMailer,
    private _googleVerifier: IGoogleVerifier,
    /** How long a refresh session lives. From config (REFRESH_TTL_DAYS). */
    private _refreshExpiresInDays: number,
  ) {}

  /**
   * Nothing is saved as an account here. The details wait in the pending store with a code,
   * and the account is created only when the code is verified.
   */
  async register(data: IRegisterRequestDTO): Promise<IRegisterResponseDTO> {
    const { name, password, role, phone } = data;
    const email = normalizeEmail(data.email);

    if (await this._userRepository.existsByEmail(email)) throw this.emailTaken();

    const passwordHash = await this._passwordHasher.hash(password);
    const code = this._otpService.generate();
    // Replaces any earlier unfinished sign-up for this email, with its new code.
    await this._pendingSignupRepository.save({
      name,
      email,
      ...(phone ? { phone } : {}),
      passwordHash,
      role,
      otp: this.freshOtp(email, code),
      expiresAt: new Date(Date.now() + PENDING_SIGNUP_TTL_MS),
    });
    try {
      await this._mailer.send(verificationCodeMail(email, name, code, OTP_TTL_MINUTES));
    } catch (e) {
      // The verify page offers "Resend code", so a mail outage does not block sign-up.
      Logger.error("Could not send the verification email at sign-up", e);
    }
    return { email };
  }

  /** On success the account is created, already verified. Returns no session. */
  async verifyEmail(data: IVerifyEmailRequestDTO): Promise<void> {
    const email = normalizeEmail(data.email);
    const pending = await this._pendingSignupRepository.findByEmail(email);
    if (!pending) throw this.invalidCode();

    const otp = pending.otp;
    if (otp.expiresAt.getTime() <= Date.now()) {
      throw new AppError(AUTH_MESSAGES.OTP_EXPIRED, StatusCode.BAD_REQUEST, ERROR_CODES.OTP_EXPIRED);
    }
    if (otp.attempts >= OTP_MAX_ATTEMPTS) throw this.attemptsExceeded();

    if (!this._otpService.matches(email, data.code, otp.codeHash)) {
      await this._pendingSignupRepository.incrementOtpAttempts(email);
      const left = OTP_MAX_ATTEMPTS - (otp.attempts + 1);
      if (left <= 0) throw this.attemptsExceeded();
      throw new AppError(`That code is not right. ${left} ${left === 1 ? "attempt" : "attempts"} left.`, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
    }

    try {
      // The user service welcomes the new account (through the server's notifications).
      await this._userRepository.create({
        name: pending.name,
        email: pending.email,
        ...(pending.phone ? { phone: pending.phone } : {}),
        passwordHash: pending.passwordHash,
        ...(pending.googleId ? { googleId: pending.googleId } : {}),
        role: pending.role,
        emailVerified: true,
      });
    } catch (e) {
      // Two verifications racing for the same email: the unique index decides.
      if (typeof e === "object" && e && "code" in e && e.code === 11000) throw this.emailTaken();
      throw e;
    }
    await this._pendingSignupRepository.deleteByEmail(email);
  }

  async resendVerificationCode(data: IResendCodeRequestDTO): Promise<void> {
    const pending = await this._pendingSignupRepository.findByEmail(normalizeEmail(data.email));
    // Unknown, expired or already verified: say nothing, so the endpoint cannot be used to find accounts.
    if (!pending) return;

    const waitedSeconds = (Date.now() - pending.otp.sentAt.getTime()) / 1000;
    if (waitedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
      const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - waitedSeconds);
      throw new AppError(`Please wait ${wait} seconds before requesting another code.`, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RESEND_COOLDOWN);
    }

    const code = this._otpService.generate();
    await this._pendingSignupRepository.setOtp(pending.email, this.freshOtp(pending.email, code));
    await this._mailer.send(verificationCodeMail(pending.email, pending.name, code, OTP_TTL_MINUTES));
  }

  /** The shared sign-in for drivers and station owners. Admins must use the admin sign-in, so they get the same error as a wrong password. */
  async login(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    return this.authenticate(data, meta, undefined, "admin");
  }

  async adminLogin(data: ILoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    return this.authenticate(data, meta, "admin");
  }

  /**
   * Google sign-in for an existing account. The account is linked to Google if it was not already.
   * Nothing is created here: a new account must go through sign-up and its email code.
   */
  async googleLogin(data: IGoogleLoginRequestDTO, meta: IRequestMeta): Promise<ILoginServiceResult> {
    const profile = await this._googleVerifier.verifyAccessToken(data.accessToken);

    const user = await this._userRepository.findByEmail(profile.email);
    if (!user) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_NO_ACCOUNT, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    // An account already linked to a different Google account must not be taken over by this one.
    if (user.googleId && user.googleId !== profile.googleId) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }
    // Admins sign in only through the admin sign-in (email and password).
    if (user.role === "admin") {
      throw new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }
    this.assertNotBlocked(user);
    if (!user.googleId) {
      await this._userRepository.linkGoogleId(user._id.toString(), profile.googleId);
    }
    return this.issueSession(user, meta);
  }

  /**
   * Google sign-up. Like email sign-up, the account waits in the pending store until its emailed code is entered.
   * Returns no session.
   */
  async googleSignUp(data: IGoogleSignUpRequestDTO): Promise<IRegisterResponseDTO> {
    const profile = await this._googleVerifier.verifyAccessToken(data.accessToken);

    if (await this._userRepository.existsByEmail(profile.email)) throw this.emailTaken();
    if (data.role === "owner") {
      throw new AppError(AUTH_MESSAGES.GOOGLE_OWNER_NEEDS_EMAIL, StatusCode.BAD_REQUEST, ERROR_CODES.GOOGLE_OWNER_NEEDS_EMAIL);
    }

    const code = this._otpService.generate();
    await this._pendingSignupRepository.save({
      name: profile.name,
      email: profile.email,
      googleId: profile.googleId,
      role: "user",
      otp: this.freshOtp(profile.email, code),
      expiresAt: new Date(Date.now() + PENDING_SIGNUP_TTL_MS),
    });
    try {
      await this._mailer.send(verificationCodeMail(profile.email, profile.name, code, OTP_TTL_MINUTES));
    } catch (e) {
      Logger.error("Could not send the verification email at Google sign-up", e);
    }
    return { email: profile.email };
  }

  /**
   * Emails a reset code when the account exists. It answers the same way when it does not, and when a code
   * was sent a moment ago, so nobody can use this to find out which emails have accounts.
   */
  async requestPasswordReset(data: IForgotPasswordRequestDTO): Promise<void> {
    const email = normalizeEmail(data.email);
    const user = await this._userRepository.findByEmail(email);
    if (!user) return;

    const existing = await this._passwordResetRepository.findByEmail(email);
    if (existing && (Date.now() - existing.sentAt.getTime()) / 1000 < OTP_RESEND_COOLDOWN_SECONDS) return;

    const code = this._otpService.generate();
    await this._passwordResetRepository.save({
      email,
      codeHash: this._otpService.hash(`reset:${email}`, code),
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    try {
      await this._mailer.send(passwordResetMail(email, user.name, code, OTP_TTL_MINUTES));
    } catch (e) {
      // The page offers a resend, so a mail outage does not leave the user stuck.
      Logger.error("Could not send the password reset email", e);
    }
  }

  async verifyResetCode(data: IVerifyResetCodeRequestDTO): Promise<IResetTokenResponseDTO> {
    const email = normalizeEmail(data.email);
    await this.checkEmailedCode(email, `reset:${email}`, data.code);

    // The code is right. A one-time token proves it for the next step. Only its hash is stored.
    const resetToken = randomBytes(32).toString("base64url");
    await this._passwordResetRepository.setResetToken(email, sha256(resetToken), new Date(Date.now() + RESET_TOKEN_TTL_MS));
    return { resetToken };
  }

  async resetPassword(data: IResetPasswordRequestDTO): Promise<void> {
    const email = normalizeEmail(data.email);
    const reset = await this._passwordResetRepository.findByEmail(email);

    // The token must exist, be unexpired, and match. Anything else is the same answer: start again.
    const stored = reset?.resetTokenHash;
    const given = Buffer.from(sha256(data.resetToken), "utf8");
    const tokenOk =
      !!stored &&
      !!reset?.resetTokenExpiresAt &&
      reset.resetTokenExpiresAt.getTime() > Date.now() &&
      Buffer.from(stored, "utf8").length === given.length &&
      timingSafeEqual(Buffer.from(stored, "utf8"), given);
    const user = tokenOk ? await this._userRepository.findByEmail(email) : null;
    if (!user) throw this.resetSessionInvalid();

    await this._userRepository.updatePassword(user._id.toString(), await this._passwordHasher.hash(data.password));
    // One use only, and every device that was signed in must sign in again with the new password.
    await this._passwordResetRepository.deleteByEmail(email);
    await this._sessionRepository.revokeAllForUser(user._id.toString());
  }

  async requestSetPassword(userId: string): Promise<void> {
    const user = await this.currentUser(userId);
    const existing = await this._passwordResetRepository.findByEmail(user.email);
    if (existing && (Date.now() - existing.sentAt.getTime()) / 1000 < OTP_RESEND_COOLDOWN_SECONDS) return;

    const code = this._otpService.generate();
    await this._passwordResetRepository.save({
      email: user.email,
      codeHash: this._otpService.hash(`setpw:${user.email}`, code),
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    // Unlike the forgot-password flow, the caller is signed in, so a send failure can be reported.
    await this._mailer.send(passwordResetMail(user.email, user.name, code, OTP_TTL_MINUTES, user.passwordHash ? "reset" : "set"));
  }

  async setPassword(userId: string, data: ISetPasswordRequestDTO): Promise<void> {
    const user = await this.currentUser(userId);
    await this.checkEmailedCode(user.email, `setpw:${user.email}`, data.code);
    await this._userRepository.updatePassword(userId, await this._passwordHasher.hash(data.password));
    await this._passwordResetRepository.deleteByEmail(user.email);
    // The person is already signed in and just proved their email, so their session stays.
  }

  async changePassword(userId: string, data: IChangePasswordRequestDTO): Promise<void> {
    const user = await this._userRepository.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (!user.passwordHash) throw new AppError(AUTH_MESSAGES.NO_PASSWORD_YET, StatusCode.CONFLICT, ERROR_CODES.NO_PASSWORD_YET);
    // 400, not 401: a 401 would make the client think the session expired and try to refresh it.
    if (!(await this._passwordHasher.compare(data.currentPassword, user.passwordHash))) {
      throw new AppError(AUTH_MESSAGES.CURRENT_PASSWORD_WRONG, StatusCode.BAD_REQUEST, ERROR_CODES.CURRENT_PASSWORD_WRONG);
    }
    if (data.newPassword === data.currentPassword) {
      throw new AppError(AUTH_MESSAGES.NEW_PASSWORD_SAME, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    await this._userRepository.updatePassword(userId, await this._passwordHasher.hash(data.newPassword));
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
    // A blocked account's session ends here, so it cannot be renewed.
    if (!user || user.blocked) throw this.refreshFailed();

    // Atomic: if another request already rotated this token, this one loses.
    if (!(await this._sessionRepository.revokeById(session._id.toString()))) throw this.refreshFailed();

    return this.issueSession(user, meta);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this._sessionRepository.revokeByTokenHash(this._tokenService.hashRefreshToken(refreshToken));
  }

  async revokeSessions(userId: string): Promise<void> {
    await this._sessionRepository.revokeAllForUser(userId);
  }

  async credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean } | null> {
    if (!/^[a-f0-9]{24}$/.test(userId)) return null;
    const found = await Credentials.findById(userId).select("+passwordHash");
    return found ? { hasPassword: !!found.passwordHash, emailVerified: found.emailVerified } : null;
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
  private async authenticate(data: ILoginRequestDTO, meta: IRequestMeta, onlyRole?: Role, exceptRole?: Role): Promise<ILoginServiceResult> {
    const user = await this._userRepository.findByEmailWithPassword(data.email);
    const ok = await this._passwordHasher.compare(data.password, user?.passwordHash);
    if (!user || !ok || (onlyRole && user.role !== onlyRole) || (exceptRole && user.role === exceptRole)) {
      throw new AppError(AUTH_MESSAGES.INVALID_CREDENTIALS, StatusCode.UNAUTHORIZED, ERROR_CODES.INVALID_CREDENTIALS);
    }
    // Only after the password is right, so this message cannot be used to probe for accounts.
    if (!user.emailVerified) {
      throw new AppError(AUTH_MESSAGES.EMAIL_NOT_VERIFIED, StatusCode.FORBIDDEN, ERROR_CODES.EMAIL_NOT_VERIFIED);
    }
    this.assertNotBlocked(user);
    return this.issueSession(user, meta);
  }

  private assertNotBlocked(user: IUser): void {
    if (user.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
  }

  /** A fresh code's record: its hash, a fresh expiry and attempt count. The code itself is never stored. */
  private freshOtp(email: string, code: string): IPendingSignupOtp {
    return {
      codeHash: this._otpService.hash(email, code),
      expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
    };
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

  /** The same answer for "no such account" and "wrong code", so the verify step does not reveal accounts. */
  /** The signed-in account. Used by the emailed-code flow, which suits a first password and a forgotten one alike. */
  private async currentUser(userId: string): Promise<IUser> {
    const user = await this._userRepository.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    return user;
  }

  /** Checks an emailed code against the stored reset row. Counts wrong guesses and caps them. */
  private async checkEmailedCode(email: string, purpose: string, code: string): Promise<void> {
    const reset = await this._passwordResetRepository.findByEmail(email);
    if (!reset) throw this.invalidCode();

    if (reset.otpExpiresAt.getTime() <= Date.now()) {
      throw new AppError(AUTH_MESSAGES.OTP_EXPIRED, StatusCode.BAD_REQUEST, ERROR_CODES.OTP_EXPIRED);
    }
    if (reset.attempts >= OTP_MAX_ATTEMPTS) throw this.attemptsExceeded();

    if (!this._otpService.matches(purpose, code, reset.codeHash)) {
      await this._passwordResetRepository.incrementAttempts(email);
      const left = OTP_MAX_ATTEMPTS - (reset.attempts + 1);
      if (left <= 0) throw this.attemptsExceeded();
      throw new AppError(`That code is not right. ${left} ${left === 1 ? "attempt" : "attempts"} left.`, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
    }
  }

  private invalidCode(): AppError {
    return new AppError(AUTH_MESSAGES.INVALID_OTP, StatusCode.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
  }

  private attemptsExceeded(): AppError {
    return new AppError(AUTH_MESSAGES.OTP_ATTEMPTS_EXCEEDED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.OTP_ATTEMPTS_EXCEEDED);
  }

  private resetSessionInvalid(): AppError {
    return new AppError(AUTH_MESSAGES.RESET_SESSION_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.RESET_SESSION_INVALID);
  }

  private refreshFailed(): AppError {
    return new AppError(AUTH_MESSAGES.REFRESH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
  }
}
