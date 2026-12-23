import { describe, expect, it } from "vitest";
import { FIELD_MESSAGES } from "../../../constants/messages";
import { firstFieldErrors } from "../../../utils/validation";
import { forgotPasswordSchema, loginSchema, resetPasswordFormSchema, signUpFormSchema, verifyCodeSchema } from "./auth.validations";

/** The form's error messages for these values: what the page would show under each field. */
const errorsFor = (schema: { safeParse: (v: unknown) => { success: boolean; error?: Parameters<typeof firstFieldErrors>[0] } }, values: unknown) => {
  const result = schema.safeParse(values);
  return result.success ? {} : firstFieldErrors(result.error!);
};

describe("login form", () => {
  it("needs an email and a password, nothing more (the server checks the password)", () => {
    expect(errorsFor(loginSchema, { email: "asha@example.test", password: "x" })).toEqual({});
    expect(errorsFor(loginSchema, { email: "", password: "" })).toEqual({ email: FIELD_MESSAGES.EMAIL_REQUIRED, password: FIELD_MESSAGES.PASSWORD_REQUIRED });
  });

  it("explains an email that is not an email", () => {
    expect(errorsFor(loginSchema, { email: "asha@", password: "x" }).email).toBe(FIELD_MESSAGES.EMAIL_INVALID);
  });
});

describe("sign-up form", () => {
  const driverForm = signUpFormSchema({ showPhone: false, requireConfirmPassword: true, requireTerms: true });
  const ownerForm = signUpFormSchema({ showPhone: true, requireConfirmPassword: true, requireTerms: true });
  const valid = { name: "Asha Driver", email: "asha@example.test", password: "correct horse 9", confirmPassword: "correct horse 9", terms: true };

  it("accepts a complete driver sign-up", () => {
    expect(errorsFor(driverForm, valid)).toEqual({});
  });

  it("uses the same password rules as the server: 8 characters to 72 bytes", () => {
    expect(errorsFor(driverForm, { ...valid, password: "1234567", confirmPassword: "1234567" }).password).toBe(FIELD_MESSAGES.PASSWORD_TOO_SHORT);
    const long = "é".repeat(37); // 37 characters, 74 bytes
    expect(errorsFor(driverForm, { ...valid, password: long, confirmPassword: long }).password).toBe(FIELD_MESSAGES.PASSWORD_TOO_LONG);
  });

  it("asks for the confirmation, then for it to match", () => {
    expect(errorsFor(driverForm, { ...valid, confirmPassword: "" }).confirmPassword).toBe(FIELD_MESSAGES.CONFIRM_REQUIRED);
    expect(errorsFor(driverForm, { ...valid, confirmPassword: "correct horse 8" }).confirmPassword).toBe(FIELD_MESSAGES.PASSWORD_MISMATCH);
  });

  it("needs the terms accepted", () => {
    expect(errorsFor(driverForm, { ...valid, terms: false }).terms).toBe(FIELD_MESSAGES.TERMS_REQUIRED);
  });

  it("asks owners for a valid mobile number, ignoring spaces and dashes", () => {
    expect(errorsFor(ownerForm, valid).phone).toBe(FIELD_MESSAGES.PHONE_REQUIRED);
    expect(errorsFor(ownerForm, { ...valid, phone: "98765" }).phone).toBe(FIELD_MESSAGES.PHONE_INVALID);
    expect(errorsFor(ownerForm, { ...valid, phone: "+91 98765-43210" })).toEqual({});
  });

  it("does not ask drivers for a phone, or for confirmation and terms when the form leaves them out", () => {
    const minimal = signUpFormSchema({ showPhone: false, requireConfirmPassword: false, requireTerms: false });
    expect(errorsFor(minimal, { name: "Asha", email: "asha@example.test", password: "correct horse 9" })).toEqual({});
  });

  it("shows only the first problem for each field", () => {
    const errors = errorsFor(driverForm, { name: "", email: "", password: "" });
    expect(Object.keys(errors).sort()).toEqual(["confirmPassword", "email", "name", "password", "terms"]);
    expect(errors.email).toBe(FIELD_MESSAGES.EMAIL_REQUIRED);
  });
});

describe("codes and password reset", () => {
  it.each([
    ["123456", true],
    [" 123456 ", true],
    ["12345", false],
    ["abcdef", false],
  ])("code %j is valid: %s", (code, ok) => {
    expect(verifyCodeSchema.safeParse({ code }).success).toBe(ok);
  });

  it("forgot password needs a valid email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "asha@example.test" }).success).toBe(true);
    expect(forgotPasswordSchema.safeParse({ email: "asha" }).success).toBe(false);
  });

  it("reset password applies the password rules and checks the confirmation", () => {
    expect(errorsFor(resetPasswordFormSchema, { password: "brand new 1", confirmPassword: "brand new 1" })).toEqual({});
    expect(errorsFor(resetPasswordFormSchema, { password: "short", confirmPassword: "short" }).password).toBe(FIELD_MESSAGES.PASSWORD_TOO_SHORT);
    expect(errorsFor(resetPasswordFormSchema, { password: "brand new 1", confirmPassword: "brand new 2" }).confirmPassword).toBe(FIELD_MESSAGES.PASSWORD_MISMATCH);
    expect(errorsFor(resetPasswordFormSchema, { password: "brand new 1", confirmPassword: "" }).confirmPassword).toBe(FIELD_MESSAGES.CONFIRM_REQUIRED);
  });
});
