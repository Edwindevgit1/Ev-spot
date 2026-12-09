/*
 * Unit tests for the building blocks of authentication: input validation, one-time codes, access tokens and password
 * hashing. The sign-up, login and session flows over HTTP are in auth.test.ts.
 */
import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIELD_MESSAGES } from "../../shared/constants/messages.js";
import { BcryptPasswordHasher } from "./services/auth/bcryptPasswordHasher.js";
import { TokenService } from "./services/auth/token.service.js";
import { OTP_LENGTH, OtpService } from "./services/otp/otp.service.js";
import { changePasswordSchema, loginSchema, registerSchema, resetPasswordSchema, verifyEmailSchema } from "./validations/auth.validations.js";

/** The message Zod gives for one field, or undefined when that field is valid. */
const fieldError = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, field: string) => result.error?.issues.find((i) => i.path[1] === field)?.message;

describe("registerSchema: sign-up input", () => {
  const valid = { name: "Asha Driver", email: "asha@example.test", password: "correct horse 9" };
  const parse = (body: Record<string, unknown>) => registerSchema.safeParse({ body });

  it("accepts a driver, trims the name, lowercases the email and defaults the role to user", () => {
    const result = parse({ ...valid, name: "  Asha Driver ", email: "  Asha@Example.TEST " });
    expect(result.success).toBe(true);
    expect(result.data?.body).toMatchObject({ name: "Asha Driver", email: "asha@example.test", role: "user" });
  });

  describe("password rules", () => {
    it("needs at least 8 characters", () => {
      expect(fieldError(parse({ ...valid, password: "1234567" }), "password")).toBe(FIELD_MESSAGES.PASSWORD_TOO_SHORT);
      expect(parse({ ...valid, password: "12345678" }).success).toBe(true);
    });

    it("allows exactly 72 bytes, and refuses 73, because bcrypt would silently ignore the rest", () => {
      expect(parse({ ...valid, password: "a".repeat(72) }).success).toBe(true);
      expect(fieldError(parse({ ...valid, password: "a".repeat(73) }), "password")).toBe(FIELD_MESSAGES.PASSWORD_TOO_LONG);
    });

    it("counts bytes, not characters: 30 emoji are 120 bytes", () => {
      const emoji = "🔋".repeat(30); // 30 characters, 4 bytes each
      expect(emoji.length).toBeLessThan(72);
      expect(fieldError(parse({ ...valid, password: emoji }), "password")).toBe(FIELD_MESSAGES.PASSWORD_TOO_LONG);
    });

    it("refuses a missing or non-string password", () => {
      expect(fieldError(parse({ ...valid, password: undefined }), "password")).toBe(FIELD_MESSAGES.PASSWORD_REQUIRED);
      expect(parse({ ...valid, password: 12345678 }).success).toBe(false);
    });
  });

  it.each(["", "plainaddress", "@no-local.test", "two@@example.test", "spaces in@example.test"])("rejects the email %j", (email) => {
    expect(fieldError(parse({ ...valid, email }), "email")).toBe(FIELD_MESSAGES.EMAIL_INVALID);
  });

  it("rejects a name that is too short or too long", () => {
    expect(fieldError(parse({ ...valid, name: " A " }), "name")).toBe(FIELD_MESSAGES.NAME_REQUIRED);
    expect(fieldError(parse({ ...valid, name: "x".repeat(81) }), "name")).toBe(FIELD_MESSAGES.NAME_TOO_LONG);
  });

  it("does not let anyone sign up as an admin", () => {
    expect(parse({ ...valid, role: "admin" }).success).toBe(false);
  });

  it("requires owners to give a mobile number", () => {
    expect(fieldError(parse({ ...valid, role: "owner" }), "phone")).toBe(FIELD_MESSAGES.PHONE_REQUIRED);
    expect(fieldError(parse({ ...valid, role: "owner", phone: "   " }), "phone")).toBe(FIELD_MESSAGES.PHONE_REQUIRED);
    expect(parse({ ...valid, role: "owner", phone: "+91 98765-43210" }).success).toBe(true);
  });

  it.each(["12345", "98765abcde", "+91 98765 43210 12345"])("rejects the mobile number %j for anyone who gives one", (phone) => {
    expect(fieldError(parse({ ...valid, phone }), "phone")).toBe(FIELD_MESSAGES.PHONE_INVALID);
  });
});

describe("other auth schemas", () => {
  it("login needs an email and any non-empty password (old passwords may predate the rules)", () => {
    expect(loginSchema.safeParse({ body: { email: "a@b.test", password: "x" } }).success).toBe(true);
    expect(loginSchema.safeParse({ body: { email: "a@b.test", password: "" } }).success).toBe(false);
    expect(loginSchema.safeParse({ body: { email: "a@b.test", password: "x".repeat(1025) } }).success).toBe(false);
  });

  it.each([
    ["123456", true],
    [" 012345 ", true],
    ["12345", false],
    ["1234567", false],
    ["12345a", false],
  ])("verification code %j valid: %s", (code, ok) => {
    expect(verifyEmailSchema.safeParse({ body: { email: "a@b.test", code } }).success).toBe(ok);
  });

  it("change password applies the new-password rules only to the new one", () => {
    expect(changePasswordSchema.safeParse({ body: { currentPassword: "old", newPassword: "brand new 99" } }).success).toBe(true);
    expect(changePasswordSchema.safeParse({ body: { currentPassword: "old", newPassword: "short" } }).success).toBe(false);
  });

  it("reset password needs a reset token of a sane length", () => {
    const body = { email: "a@b.test", password: "brand new 99" };
    expect(resetPasswordSchema.safeParse({ body: { ...body, resetToken: "t".repeat(43) } }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ body: { ...body, resetToken: "short" } }).success).toBe(false);
  });
});

describe("OtpService: one-time codes", () => {
  const otp = new OtpService("otp-test-secret");

  it("generates a 6-digit code, keeping leading zeros", () => {
    for (let i = 0; i < 200; i++) expect(otp.generate()).toMatch(new RegExp(`^\\d{${OTP_LENGTH}}$`));
  });

  it("matches the right code for the right account only", () => {
    const stored = otp.hash("asha@example.test", "042137");
    expect(otp.matches("asha@example.test", "042137", stored)).toBe(true);
    expect(otp.matches("asha@example.test", "042138", stored)).toBe(false);
    expect(otp.matches("ravi@example.test", "042137", stored)).toBe(false);
  });

  it("stores a keyed hash, never the code itself", () => {
    const stored = otp.hash("asha@example.test", "042137");
    expect(stored).not.toContain("042137");
    expect(new OtpService("another-secret").hash("asha@example.test", "042137")).not.toBe(stored);
  });

  it("does not crash on a malformed stored hash", () => {
    expect(otp.matches("asha@example.test", "042137", "")).toBe(false);
  });
});

describe("TokenService: access tokens", () => {
  const config = { accessSecret: "token-test-secret-token-test-secret", accessExpiresInMinutes: 15 };
  const tokens = new TokenService(config);
  const userId = "64b7f0c2a1b2c3d4e5f6a7b8";

  afterEach(() => vi.useRealTimers());

  it("round-trips the user id and role", () => {
    expect(tokens.verifyAccessToken(tokens.generateAccessToken({ userId, role: "owner" }))).toEqual({ userId, role: "owner" });
  });

  it("rejects a token after it expires", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    const token = tokens.generateAccessToken({ userId, role: "user" });
    vi.setSystemTime(new Date("2026-12-10T10:14:00Z"));
    expect(tokens.verifyAccessToken(token)).not.toBeNull();
    vi.setSystemTime(new Date("2026-12-10T10:16:00Z"));
    expect(tokens.verifyAccessToken(token)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const forged = jwt.sign({ role: "admin" }, "attacker-secret-attacker-secret!!", { subject: userId, algorithm: "HS256" });
    expect(tokens.verifyAccessToken(forged)).toBeNull();
  });

  it('rejects an unsigned "alg: none" token claiming to be an admin', () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: userId, role: "admin", exp: 9_999_999_999 })}.`;
    expect(tokens.verifyAccessToken(unsigned)).toBeNull();
  });

  it("rejects a validly signed token with an unknown role or no subject", () => {
    expect(tokens.verifyAccessToken(jwt.sign({ role: "superuser" }, config.accessSecret, { subject: userId }))).toBeNull();
    expect(tokens.verifyAccessToken(jwt.sign({ role: "user" }, config.accessSecret))).toBeNull();
  });

  it("rejects garbage without throwing", () => {
    expect(tokens.verifyAccessToken("not.a.token")).toBeNull();
    expect(tokens.verifyAccessToken("")).toBeNull();
  });

  it("makes random refresh tokens and stores only their hash", () => {
    const a = tokens.generateRefreshToken();
    expect(a).not.toBe(tokens.generateRefreshToken());
    expect(tokens.hashRefreshToken(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(tokens.hashRefreshToken(a)).toBe(tokens.hashRefreshToken(a));
  });
});

describe("BcryptPasswordHasher", () => {
  const hasher = new BcryptPasswordHasher(4);

  it("hashes a password so that only the same password matches", async () => {
    const hash = await hasher.hash("correct horse 9");
    expect(hash).not.toContain("correct horse 9");
    expect(await hasher.compare("correct horse 9", hash)).toBe(true);
    expect(await hasher.compare("correct horse 8", hash)).toBe(false);
  });

  it("returns false (after doing the same work) for an account with no password, such as a Google sign-up", async () => {
    expect(await hasher.compare("anything", undefined)).toBe(false);
    expect(await hasher.compare("not-a-real-password", undefined)).toBe(false);
  });
});
