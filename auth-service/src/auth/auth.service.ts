import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AccountsService } from "../accounts/accounts.service";
import type { Account } from "../accounts/domain/account";
import { GoogleVerifier } from "../clients/google/google-verifier";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { passwordResetMail } from "../mail/templates/password-reset.mail";
import { verificationCodeMail } from "../mail/templates/verification-code.mail";
import { Mailer } from "../mailer/mailer";
import { PasswordResetRepository } from "../password-resets/infrastructure/persistence/password-reset.repository";
import type { EmailedCode } from "../pending-signups/domain/pending-signup";
import { PendingSignupRepository } from "../pending-signups/infrastructure/persistence/pending-signup.repository";
import type { Role } from "../roles/roles.enum";
import { SessionRepository } from "../sessions/infrastructure/persistence/session.repository";
import { AppError } from "../utils/app-error";
import type { ChangePasswordDto } from "./dto/change-password.dto";
import type { EmailDto } from "./dto/email.dto";
import type { GoogleLoginDto, GoogleSignUpDto } from "./dto/google.dto";
import type { LoginDto } from "./dto/login.dto";
import type { ResetPasswordDto } from "./dto/reset-password.dto";
import type { SetPasswordDto } from "./dto/set-password.dto";
import type { SignUpDto } from "./dto/sign-up.dto";
import type { ResetTokenDto, SignedUpDto } from "./dto/responses.dto";
import type { VerifyEmailDto } from "./dto/verify-email.dto";
import { OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, OTP_TTL_MINUTES, OtpService } from "./otp.service";
import { PasswordHasher } from "./password-hasher";
import { TokenService } from "./token.service";

export interface RequestMeta {
  userAgent?: string;
}

/** What a sign-in hands the controller. The tokens become httpOnly cookies there, never JSON. */
export interface SignedIn {
  user: Account;
  accessToken: string;
  refreshToken: string;
}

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

/** Sign-up, sign-in, sessions and passwords. Knows nothing about HTTP. */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly refreshTtlDays: number;

  constructor(
    private readonly accountsService: AccountsService,
    private readonly pendingSignupRepository: PendingSignupRepository,
    private readonly passwordResetRepository: PasswordResetRepository,
    private readonly sessionRepository: SessionRepository,
    private readonly tokenService: TokenService,
    private readonly passwordHasher: PasswordHasher,
    private readonly otpService: OtpService,
    private readonly mailer: Mailer,
    private readonly googleVerifier: GoogleVerifier,
    configService: ConfigService<AllConfigType>,
  ) {
    this.refreshTtlDays = configService.getOrThrow("auth.refreshTtlDays", { infer: true });
  }

  /**
   * Nothing is saved as an account here. The details wait in the pending store with a code,
   * and the account is created only when the code is verified.
   */
  async register(data: SignUpDto): Promise<SignedUpDto> {
    const { name, password, role, phone } = data;
    const email = normalizeEmail(data.email);

    if (await this.accountsService.existsByEmail(email)) throw this.emailTaken();

    const passwordHash = await this.passwordHasher.hash(password);
    const code = this.otpService.generate();
    // Replaces any earlier unfinished sign-up for this email, with its new code.
    await this.pendingSignupRepository.save({
      name,
      email,
      ...(phone ? { phone } : {}),
      passwordHash,
      role,
      otp: this.freshOtp(email, code),
      expiresAt: new Date(Date.now() + PENDING_SIGNUP_TTL_MS),
    });
    try {
      await this.mailer.send(verificationCodeMail(email, name, code, OTP_TTL_MINUTES));
    } catch (e) {
      // The verify page offers "Resend code", so a mail outage does not block sign-up.
      this.logger.error("Could not send the verification email at sign-up", e);
    }
    return { email };
  }

  /** On success the account is created, already verified. Returns no session. */
  async verifyEmail(data: VerifyEmailDto): Promise<void> {
    const email = normalizeEmail(data.email);
    const pending = await this.pendingSignupRepository.findByEmail(email);
    if (!pending) throw this.invalidCode();

    const otp = pending.otp;
    if (otp.expiresAt.getTime() <= Date.now()) {
      throw new AppError(AUTH_MESSAGES.OTP_EXPIRED, HttpStatus.BAD_REQUEST, ERROR_CODES.OTP_EXPIRED);
    }
    if (otp.attempts >= OTP_MAX_ATTEMPTS) throw this.attemptsExceeded();

    if (!this.otpService.matches(email, data.code, otp.codeHash)) {
      await this.pendingSignupRepository.incrementOtpAttempts(email);
      const left = OTP_MAX_ATTEMPTS - (otp.attempts + 1);
      if (left <= 0) throw this.attemptsExceeded();
      throw new AppError(`That code is not right. ${left} ${left === 1 ? "attempt" : "attempts"} left.`, HttpStatus.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
    }

    try {
      // The user service welcomes the new account (through the notification service).
      await this.accountsService.create({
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
    await this.pendingSignupRepository.deleteByEmail(email);
  }

  /** Sends a new code. Silent for unknown or expired sign-ups, so nothing leaks. Throttled by the cooldown. */
  async resendVerificationCode(data: EmailDto): Promise<void> {
    const pending = await this.pendingSignupRepository.findByEmail(normalizeEmail(data.email));
    // Unknown, expired or already verified: say nothing, so the endpoint cannot be used to find accounts.
    if (!pending) return;

    const waitedSeconds = (Date.now() - pending.otp.sentAt.getTime()) / 1000;
    if (waitedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
      const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - waitedSeconds);
      throw new AppError(`Please wait ${wait} seconds before requesting another code.`, HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.RESEND_COOLDOWN);
    }

    const code = this.otpService.generate();
    await this.pendingSignupRepository.setOtp(pending.email, this.freshOtp(pending.email, code));
    await this.mailer.send(verificationCodeMail(pending.email, pending.name, code, OTP_TTL_MINUTES));
  }

  /** The shared sign-in for drivers and station owners. Admins must use the admin sign-in, so they get the same error as a wrong password. */
  async login(data: LoginDto, meta: RequestMeta): Promise<SignedIn> {
    return this.authenticate(data, meta, undefined, "admin");
  }

  /** Only an account with the admin role gets a session. Anyone else sees INVALID_CREDENTIALS. */
  async adminLogin(data: LoginDto, meta: RequestMeta): Promise<SignedIn> {
    return this.authenticate(data, meta, "admin");
  }

  /**
   * Google sign-in for an existing account. The account is linked to Google if it was not already.
   * Nothing is created here: a new account must go through sign-up and its email code.
   */
  async googleLogin(data: GoogleLoginDto, meta: RequestMeta): Promise<SignedIn> {
    const profile = await this.googleVerifier.verifyAccessToken(data.accessToken);

    const user = await this.accountsService.findByEmail(profile.email);
    if (!user) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_NO_ACCOUNT, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    // An account already linked to a different Google account must not be taken over by this one.
    if (user.googleId && user.googleId !== profile.googleId) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, HttpStatus.UNAUTHORIZED, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }
    // Admins sign in only through the admin sign-in (email and password).
    if (user.role === "admin") {
      throw new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, HttpStatus.UNAUTHORIZED, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }
    this.assertNotBlocked(user);
    if (!user.googleId) {
      await this.accountsService.linkGoogleId(user.id, profile.googleId);
    }
    return this.issueSession(user, meta);
  }

  /**
   * Google sign-up. Like email sign-up, the account waits in the pending store until its emailed code is entered.
   * Returns no session.
   */
  async googleSignUp(data: GoogleSignUpDto): Promise<SignedUpDto> {
    const profile = await this.googleVerifier.verifyAccessToken(data.accessToken);

    if (await this.accountsService.existsByEmail(profile.email)) throw this.emailTaken();
    if (data.role === "owner") {
      throw new AppError(AUTH_MESSAGES.GOOGLE_OWNER_NEEDS_EMAIL, HttpStatus.BAD_REQUEST, ERROR_CODES.GOOGLE_OWNER_NEEDS_EMAIL);
    }

    const code = this.otpService.generate();
    await this.pendingSignupRepository.save({
      name: profile.name,
      email: profile.email,
      googleId: profile.googleId,
      role: "user",
      otp: this.freshOtp(profile.email, code),
      expiresAt: new Date(Date.now() + PENDING_SIGNUP_TTL_MS),
    });
    try {
      await this.mailer.send(verificationCodeMail(profile.email, profile.name, code, OTP_TTL_MINUTES));
    } catch (e) {
      this.logger.error("Could not send the verification email at Google sign-up", e);
    }
    return { email: profile.email };
  }

  /**
   * Emails a reset code when the account exists. It answers the same way when it does not, and when a code
   * was sent a moment ago, so nobody can use this to find out which emails have accounts.
   */
  async requestPasswordReset(data: EmailDto): Promise<void> {
    const email = normalizeEmail(data.email);
    const user = await this.accountsService.findByEmail(email);
    if (!user) return;

    const existing = await this.passwordResetRepository.findByEmail(email);
    if (existing && (Date.now() - existing.sentAt.getTime()) / 1000 < OTP_RESEND_COOLDOWN_SECONDS) return;

    const code = this.otpService.generate();
    await this.passwordResetRepository.save({
      email,
      codeHash: this.otpService.hash(`reset:${email}`, code),
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    try {
      await this.mailer.send(passwordResetMail(email, user.name, code, OTP_TTL_MINUTES));
    } catch (e) {
      // The page offers a resend, so a mail outage does not leave the user stuck.
      this.logger.error("Could not send the password reset email", e);
    }
  }

  /** Checks the reset code. On success returns a one-time token that allows exactly one password change. */
  async verifyResetCode(data: VerifyEmailDto): Promise<ResetTokenDto> {
    const email = normalizeEmail(data.email);
    await this.checkEmailedCode(email, `reset:${email}`, data.code);

    // The code is right. A one-time token proves it for the next step. Only its hash is stored.
    const resetToken = randomBytes(32).toString("base64url");
    await this.passwordResetRepository.setResetToken(email, sha256(resetToken), new Date(Date.now() + RESET_TOKEN_TTL_MS));
    return { resetToken };
  }

  /** Saves the new password, ends every session, and uses up the reset. */
  async resetPassword(data: ResetPasswordDto): Promise<void> {
    const email = normalizeEmail(data.email);
    const reset = await this.passwordResetRepository.findByEmail(email);

    // The token must exist, be unexpired, and match. Anything else is the same answer: start again.
    const stored = reset?.resetTokenHash;
    const given = Buffer.from(sha256(data.resetToken), "utf8");
    const tokenOk =
      !!stored &&
      !!reset?.resetTokenExpiresAt &&
      reset.resetTokenExpiresAt.getTime() > Date.now() &&
      Buffer.from(stored, "utf8").length === given.length &&
      timingSafeEqual(Buffer.from(stored, "utf8"), given);
    const user = tokenOk ? await this.accountsService.findByEmail(email) : null;
    if (!user) throw this.resetSessionInvalid();

    await this.accountsService.updatePassword(user.id, await this.passwordHasher.hash(data.password));
    // One use only, and every device that was signed in must sign in again with the new password.
    await this.passwordResetRepository.deleteByEmail(email);
    await this.sessionRepository.revokeAllForUser(user.id);
  }

  /** Signed in: emails a code to the account's own address. For a first password (Google) or a forgotten current one. */
  async requestSetPassword(userId: string): Promise<void> {
    const user = await this.currentUser(userId);
    const existing = await this.passwordResetRepository.findByEmail(user.email);
    if (existing && (Date.now() - existing.sentAt.getTime()) / 1000 < OTP_RESEND_COOLDOWN_SECONDS) return;

    const code = this.otpService.generate();
    await this.passwordResetRepository.save({
      email: user.email,
      codeHash: this.otpService.hash(`setpw:${user.email}`, code),
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    // Unlike the forgot-password flow, the caller is signed in, so a send failure can be reported.
    await this.mailer.send(passwordResetMail(user.email, user.name, code, OTP_TTL_MINUTES, user.passwordHash ? "reset" : "set"));
  }

  /** Checks that code and saves the new password. The session stays signed in. */
  async setPassword(userId: string, data: SetPasswordDto): Promise<void> {
    const user = await this.currentUser(userId);
    await this.checkEmailedCode(user.email, `setpw:${user.email}`, data.code);
    await this.accountsService.updatePassword(userId, await this.passwordHasher.hash(data.password));
    await this.passwordResetRepository.deleteByEmail(user.email);
    // The person is already signed in and just proved their email, so their session stays.
  }

  /** Needs the current password. The session stays signed in. */
  async changePassword(userId: string, data: ChangePasswordDto): Promise<void> {
    const user = await this.accountsService.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    if (!user.passwordHash) throw new AppError(AUTH_MESSAGES.NO_PASSWORD_YET, HttpStatus.CONFLICT, ERROR_CODES.NO_PASSWORD_YET);
    // 400, not 401: a 401 would make the client think the session expired and try to refresh it.
    if (!(await this.passwordHasher.compare(data.currentPassword, user.passwordHash))) {
      throw new AppError(AUTH_MESSAGES.CURRENT_PASSWORD_WRONG, HttpStatus.BAD_REQUEST, ERROR_CODES.CURRENT_PASSWORD_WRONG);
    }
    if (data.newPassword === data.currentPassword) {
      throw new AppError(AUTH_MESSAGES.NEW_PASSWORD_SAME, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    await this.accountsService.updatePassword(userId, await this.passwordHasher.hash(data.newPassword));
  }

  /** Rotates the refresh token. A token reused outside the grace window revokes every session. */
  async refreshToken(refreshToken: string, meta: RequestMeta): Promise<SignedIn> {
    const session = await this.sessionRepository.findByTokenHash(this.tokenService.hashRefreshToken(refreshToken));
    if (!session) throw this.refreshFailed();

    if (session.revokedAt) {
      // An old token showing up again after rotation means it was copied. End every session.
      if (Date.now() - session.revokedAt.getTime() > REUSE_GRACE_MS) {
        await this.sessionRepository.revokeAllForUser(session.userId);
      }
      throw this.refreshFailed();
    }
    if (session.expiresAt.getTime() <= Date.now()) throw this.refreshFailed();

    const user = await this.accountsService.findById(session.userId);
    // A blocked account's session ends here, so it cannot be renewed.
    if (!user || user.blocked) throw this.refreshFailed();

    // Atomic: if another request already rotated this token, this one loses.
    if (!(await this.sessionRepository.revokeById(session.id))) throw this.refreshFailed();

    return this.issueSession(user, meta);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.sessionRepository.revokeByTokenHash(this.tokenService.hashRefreshToken(refreshToken));
  }

  /** Ends every session of an account, on every device. For the user service, when an admin blocks an account or removes admin rights. */
  async revokeSessions(userId: string): Promise<void> {
    await this.sessionRepository.revokeAllForUser(userId);
  }

  /** Whether the account has a password and a verified email. Null when it has no credentials here. */
  async credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean } | null> {
    return await this.accountsService.credentials(userId);
  }

  async getMe(userId: string): Promise<Account> {
    const user = await this.accountsService.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    return user;
  }

  /** Re-reads the account, so a demoted admin loses access at once. */
  async getAdminMe(userId: string): Promise<Account> {
    const user = await this.getMe(userId);
    if (user.role !== "admin") throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return user;
  }

  // ---- private ----

  /**
   * Shared by login and adminLogin. With `onlyRole`, an account of any other role is treated exactly
   * like a wrong password: same message, no session. Nothing reveals whether the email exists.
   */
  private async authenticate(data: LoginDto, meta: RequestMeta, onlyRole?: Role, exceptRole?: Role): Promise<SignedIn> {
    const user = await this.accountsService.findByEmail(data.email);
    const ok = await this.passwordHasher.compare(data.password, user?.passwordHash);
    if (!user || !ok || (onlyRole && user.role !== onlyRole) || (exceptRole && user.role === exceptRole)) {
      throw new AppError(AUTH_MESSAGES.INVALID_CREDENTIALS, HttpStatus.UNAUTHORIZED, ERROR_CODES.INVALID_CREDENTIALS);
    }
    // Only after the password is right, so this message cannot be used to probe for accounts.
    if (!user.emailVerified) {
      throw new AppError(AUTH_MESSAGES.EMAIL_NOT_VERIFIED, HttpStatus.FORBIDDEN, ERROR_CODES.EMAIL_NOT_VERIFIED);
    }
    this.assertNotBlocked(user);
    return this.issueSession(user, meta);
  }

  private assertNotBlocked(user: Account): void {
    if (user.blocked) throw new AppError(AUTH_MESSAGES.ACCOUNT_BLOCKED, HttpStatus.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
  }

  /** A fresh code's record: its hash, a fresh expiry and attempt count. The code itself is never stored. */
  private freshOtp(email: string, code: string): EmailedCode {
    return {
      codeHash: this.otpService.hash(email, code),
      expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      sentAt: new Date(),
    };
  }

  private async issueSession(user: Account, meta: RequestMeta): Promise<SignedIn> {
    const refreshToken = this.tokenService.generateRefreshToken();
    await this.sessionRepository.create({
      userId: user.id,
      tokenHash: this.tokenService.hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + this.refreshTtlDays * 86_400_000),
      userAgent: meta.userAgent?.slice(0, 300),
    });
    const accessToken = this.tokenService.generateAccessToken({ userId: user.id, role: user.role });
    return { user, accessToken, refreshToken };
  }

  private emailTaken(): AppError {
    return new AppError(AUTH_MESSAGES.EMAIL_ALREADY_EXISTS, HttpStatus.CONFLICT, ERROR_CODES.EMAIL_TAKEN, {
      email: AUTH_MESSAGES.EMAIL_ALREADY_EXISTS,
    });
  }

  /** The signed-in account. Used by the emailed-code flow, which suits a first password and a forgotten one alike. */
  private async currentUser(userId: string): Promise<Account> {
    const user = await this.accountsService.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    return user;
  }

  /** Checks an emailed code against the stored reset row. Counts wrong guesses and caps them. */
  private async checkEmailedCode(email: string, purpose: string, code: string): Promise<void> {
    const reset = await this.passwordResetRepository.findByEmail(email);
    if (!reset) throw this.invalidCode();

    if (reset.otpExpiresAt.getTime() <= Date.now()) {
      throw new AppError(AUTH_MESSAGES.OTP_EXPIRED, HttpStatus.BAD_REQUEST, ERROR_CODES.OTP_EXPIRED);
    }
    if (reset.attempts >= OTP_MAX_ATTEMPTS) throw this.attemptsExceeded();

    if (!this.otpService.matches(purpose, code, reset.codeHash)) {
      await this.passwordResetRepository.incrementAttempts(email);
      const left = OTP_MAX_ATTEMPTS - (reset.attempts + 1);
      if (left <= 0) throw this.attemptsExceeded();
      throw new AppError(`That code is not right. ${left} ${left === 1 ? "attempt" : "attempts"} left.`, HttpStatus.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
    }
  }

  /** The same answer for "no such account" and "wrong code", so the verify step does not reveal accounts. */
  private invalidCode(): AppError {
    return new AppError(AUTH_MESSAGES.INVALID_OTP, HttpStatus.BAD_REQUEST, ERROR_CODES.INVALID_OTP);
  }

  private attemptsExceeded(): AppError {
    return new AppError(AUTH_MESSAGES.OTP_ATTEMPTS_EXCEEDED, HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.OTP_ATTEMPTS_EXCEEDED);
  }

  private resetSessionInvalid(): AppError {
    return new AppError(AUTH_MESSAGES.RESET_SESSION_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.RESET_SESSION_INVALID);
  }

  private refreshFailed(): AppError {
    return new AppError(AUTH_MESSAGES.REFRESH_FAILED, HttpStatus.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
  }
}
