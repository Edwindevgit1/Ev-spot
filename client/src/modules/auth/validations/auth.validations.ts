import { z } from "zod";
import { FIELD_MESSAGES } from "../../../constants/messages";

/** 10 to 15 digits, optionally starting with +. Spaces and dashes are removed before the check. Same rule as the server. */
const PHONE_RE = /^\+?[0-9]{10,15}$/;

const email = z.string({ error: FIELD_MESSAGES.EMAIL_REQUIRED }).trim().min(1, FIELD_MESSAGES.EMAIL_REQUIRED).max(254).email(FIELD_MESSAGES.EMAIL_INVALID);

const password = z
  .string({ error: FIELD_MESSAGES.PASSWORD_REQUIRED })
  .min(8, FIELD_MESSAGES.PASSWORD_TOO_SHORT)
  // bcrypt ignores everything after 72 bytes, so the same limit as the server applies here too.
  .refine((p) => new TextEncoder().encode(p).length <= 72, FIELD_MESSAGES.PASSWORD_TOO_LONG);

/** Login and admin login. The server checks the password; here we only check it is filled in. */
export const loginSchema = z.object({
  email,
  password: z.string({ error: FIELD_MESSAGES.PASSWORD_REQUIRED }).min(1, FIELD_MESSAGES.PASSWORD_REQUIRED),
});

export interface SignUpFormOptions {
  /** Owners give a mobile number. */
  showPhone: boolean;
  requireConfirmPassword: boolean;
  requireTerms: boolean;
}

/** Sign-up form. The optional parts depend on the form's options, so the card asks for the schema it needs. */
export const signUpFormSchema = ({ showPhone, requireConfirmPassword, requireTerms }: SignUpFormOptions) =>
  z
    .object({
      name: z.string({ error: FIELD_MESSAGES.NAME_REQUIRED }).trim().min(2, FIELD_MESSAGES.NAME_REQUIRED).max(80, FIELD_MESSAGES.NAME_TOO_LONG),
      email,
      password,
      confirmPassword: z.string().optional(),
      phone: z.string().optional(),
      terms: z.boolean().optional(),
    })
    .superRefine((v, ctx) => {
      if (showPhone) {
        const digits = v.phone?.replace(/[\s-]/g, "") ?? "";
        if (!digits) ctx.addIssue({ code: "custom", path: ["phone"], message: FIELD_MESSAGES.PHONE_REQUIRED });
        else if (!PHONE_RE.test(digits)) ctx.addIssue({ code: "custom", path: ["phone"], message: FIELD_MESSAGES.PHONE_INVALID });
      }
      if (requireConfirmPassword) {
        if (!v.confirmPassword) ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: FIELD_MESSAGES.CONFIRM_REQUIRED });
        else if (v.confirmPassword !== v.password) ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: FIELD_MESSAGES.PASSWORD_MISMATCH });
      }
      if (requireTerms && !v.terms) {
        ctx.addIssue({ code: "custom", path: ["terms"], message: FIELD_MESSAGES.TERMS_REQUIRED });
      }
    });

/** The 6-digit code from the sign-up email. */
export const verifyCodeSchema = z.object({
  code: z
    .string({ error: FIELD_MESSAGES.CODE_INVALID })
    .trim()
    .regex(/^\d{6}$/, FIELD_MESSAGES.CODE_INVALID),
});

/** The "enter your email" step of a password reset. */
export const forgotPasswordSchema = z.object({ email });

/** The new password and its confirmation. The password rules match sign-up and the server. */
export const resetPasswordFormSchema = z
  .object({
    password,
    confirmPassword: z.string({ error: FIELD_MESSAGES.CONFIRM_REQUIRED }).min(1, FIELD_MESSAGES.CONFIRM_REQUIRED),
  })
  .superRefine((v, ctx) => {
    if (v.confirmPassword && v.confirmPassword !== v.password) {
      ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: FIELD_MESSAGES.PASSWORD_MISMATCH });
    }
  });
