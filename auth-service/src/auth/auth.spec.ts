/*
 * Unit tests for the building blocks of authentication: one-time codes, access tokens, password hashing and the session
 * cookies. The input rules are in dto/dto.spec.ts, the sign-up, login and session flows over HTTP in test/auth.e2e-spec.ts.
 */
import { ConfigService } from "@nestjs/config";
import type { Response } from "express";
import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthCookiesService } from "./auth-cookies.service";
import { BcryptPasswordHasher } from "./bcrypt-password-hasher";
import { OTP_LENGTH, OtpService } from "./otp.service";
import { TokenService } from "./token.service";

const otpService = (accessSecret: string) => new OtpService(new ConfigService({ auth: { accessSecret } }));

describe("OtpService: one-time codes", () => {
  const otp = otpService("otp-test-secret");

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
    expect(otpService("another-secret").hash("asha@example.test", "042137")).not.toBe(stored);
  });

  it("does not crash on a malformed stored hash", () => {
    expect(otp.matches("asha@example.test", "042137", "")).toBe(false);
  });
});

describe("TokenService: access tokens", () => {
  const config = { accessSecret: "token-test-secret-token-test-secret", accessTtlMinutes: 15 };
  const tokens = new TokenService(new ConfigService({ auth: config }));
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
  const hasher = new BcryptPasswordHasher(new ConfigService({ auth: { bcryptSaltRounds: 4 } }));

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

describe("AuthCookiesService", () => {
  it("makes cookies that scripts cannot read, and that are Secure in production only", () => {
    const optionsIn = (environment: string) => {
      const cookie = vi.fn();
      new AuthCookiesService(new ConfigService({ app: { environment }, auth: { accessTtlMinutes: 15, refreshTtlDays: 7 } })).set({ cookie } as unknown as Response, "admin", "a", "r");
      return cookie.mock.calls;
    };
    const base = { httpOnly: true, sameSite: "lax", path: "/" };
    expect(optionsIn("production")).toEqual([
      ["ev_admin_access", "a", { ...base, secure: true, maxAge: 900_000 }],
      ["ev_admin_refresh", "r", { ...base, secure: true, maxAge: 604_800_000 }],
    ]);
    expect(optionsIn("development").map(([, , options]) => (options as { secure: boolean }).secure)).toEqual([false, false]);
  });
});
