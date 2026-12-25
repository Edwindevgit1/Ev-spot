/* Unit tests for the input rules of sign-up, login and passwords. */
import type { Type } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { FIELD_MESSAGES } from "../../constants/messages";
import type { AppError } from "../../utils/app-error";
import { AppValidationPipe } from "../../utils/app-validation.pipe";
import { ChangePasswordDto } from "./change-password.dto";
import { LoginDto } from "./login.dto";
import { ResetPasswordDto } from "./reset-password.dto";
import { SignUpDto } from "./sign-up.dto";
import { VerifyEmailDto } from "./verify-email.dto";

const pipe = new AppValidationPipe();

/** What the controller would get, or the message for each field. */
async function check(metatype: Type, body: Record<string, unknown>): Promise<{ success: boolean; data?: unknown; errors?: Record<string, string> }> {
  try {
    return { success: true, data: await pipe.transform(body, { type: "body", metatype }) };
  } catch (e) {
    return { success: false, errors: (e as AppError).errors };
  }
}

describe("sign-up input", () => {
  const valid = { name: "Asha Driver", email: "asha@example.test", password: "correct horse 9" };
  const parse = (body: Record<string, unknown>) => check(SignUpDto, body);

  it("accepts a driver, trims the name, lowercases the email and defaults the role to user", async () => {
    const result = await parse({ ...valid, name: "  Asha Driver ", email: "  Asha@Example.TEST " });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ name: "Asha Driver", email: "asha@example.test", role: "user" });
  });

  describe("password rules", () => {
    it("needs at least 8 characters", async () => {
      expect((await parse({ ...valid, password: "1234567" })).errors?.password).toBe(FIELD_MESSAGES.PASSWORD_TOO_SHORT);
      expect((await parse({ ...valid, password: "12345678" })).success).toBe(true);
    });

    it("allows exactly 72 bytes, and refuses 73, because bcrypt would silently ignore the rest", async () => {
      expect((await parse({ ...valid, password: "a".repeat(72) })).success).toBe(true);
      expect((await parse({ ...valid, password: "a".repeat(73) })).errors?.password).toBe(FIELD_MESSAGES.PASSWORD_TOO_LONG);
    });

    it("counts bytes, not characters: 30 emoji are 120 bytes", async () => {
      const emoji = "🔋".repeat(30); // 30 characters, 4 bytes each
      expect(emoji.length).toBeLessThan(72);
      expect((await parse({ ...valid, password: emoji })).errors?.password).toBe(FIELD_MESSAGES.PASSWORD_TOO_LONG);
    });

    it("refuses a missing or non-string password", async () => {
      expect((await parse({ ...valid, password: undefined })).errors?.password).toBe(FIELD_MESSAGES.PASSWORD_REQUIRED);
      expect((await parse({ ...valid, password: 12345678 })).success).toBe(false);
    });
  });

  it.each(["", "plainaddress", "@no-local.test", "two@@example.test", "spaces in@example.test"])("rejects the email %j", async (email) => {
    expect((await parse({ ...valid, email })).errors?.email).toBe(FIELD_MESSAGES.EMAIL_INVALID);
  });

  it("rejects a name that is too short or too long", async () => {
    expect((await parse({ ...valid, name: " A " })).errors?.name).toBe(FIELD_MESSAGES.NAME_REQUIRED);
    expect((await parse({ ...valid, name: "x".repeat(81) })).errors?.name).toBe(FIELD_MESSAGES.NAME_TOO_LONG);
  });

  it("does not let anyone sign up as an admin", async () => {
    expect((await parse({ ...valid, role: "admin" })).success).toBe(false);
  });

  it("requires owners to give a mobile number", async () => {
    expect((await parse({ ...valid, role: "owner" })).errors?.phone).toBe(FIELD_MESSAGES.PHONE_REQUIRED);
    expect((await parse({ ...valid, role: "owner", phone: "   " })).errors?.phone).toBe(FIELD_MESSAGES.PHONE_REQUIRED);
    expect((await parse({ ...valid, role: "owner", phone: "+91 98765-43210" })).success).toBe(true);
  });

  it.each(["12345", "98765abcde", "+91 98765 43210 12345"])("rejects the mobile number %j for anyone who gives one", async (phone) => {
    expect((await parse({ ...valid, phone })).errors?.phone).toBe(FIELD_MESSAGES.PHONE_INVALID);
  });
});

describe("other input", () => {
  it("login needs an email and any non-empty password (old passwords may predate the rules)", async () => {
    expect((await check(LoginDto, { email: "a@b.test", password: "x" })).success).toBe(true);
    expect((await check(LoginDto, { email: "a@b.test", password: "" })).success).toBe(false);
    expect((await check(LoginDto, { email: "a@b.test", password: "x".repeat(1025) })).success).toBe(false);
  });

  it.each([
    ["123456", true],
    [" 012345 ", true],
    ["12345", false],
    ["1234567", false],
    ["12345a", false],
  ])("verification code %j valid: %s", async (code, ok) => {
    expect((await check(VerifyEmailDto, { email: "a@b.test", code })).success).toBe(ok);
  });

  it("change password applies the new-password rules only to the new one", async () => {
    expect((await check(ChangePasswordDto, { currentPassword: "old", newPassword: "brand new 99" })).success).toBe(true);
    expect((await check(ChangePasswordDto, { currentPassword: "old", newPassword: "short" })).success).toBe(false);
  });

  it("reset password needs a reset token of a sane length", async () => {
    const body = { email: "a@b.test", password: "brand new 99" };
    expect((await check(ResetPasswordDto, { ...body, resetToken: "t".repeat(43) })).success).toBe(true);
    expect((await check(ResetPasswordDto, { ...body, resetToken: "short" })).success).toBe(false);
  });
});
