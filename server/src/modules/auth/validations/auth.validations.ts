import { z } from "zod";
import { FIELD_MESSAGES } from "../../../shared/constants/messages.js";

/** 10 to 15 digits, optionally starting with +. Spaces and dashes are removed before the check. */
const PHONE_RE = /^\+?[0-9]{10,15}$/;

const email = z.string({ error: FIELD_MESSAGES.EMAIL_INVALID }).trim().toLowerCase().max(254).email(FIELD_MESSAGES.EMAIL_INVALID);

/** The password rule for any new password (sign-up and reset). */
const newPassword = z
  .string({ error: FIELD_MESSAGES.PASSWORD_REQUIRED })
  .min(8, FIELD_MESSAGES.PASSWORD_TOO_SHORT)
  // bcrypt ignores everything after 72 bytes, so reject instead of silently truncating.
  .refine((p) => Buffer.byteLength(p, "utf8") <= 72, FIELD_MESSAGES.PASSWORD_TOO_LONG);

export const registerSchema = z.object({
  body: z
    .object({
      name: z.string({ error: FIELD_MESSAGES.NAME_REQUIRED }).trim().min(2, FIELD_MESSAGES.NAME_REQUIRED).max(80, FIELD_MESSAGES.NAME_TOO_LONG),
      email,
      password: newPassword,
      // Anything but these two roles (including "admin") fails validation.
      role: z.enum(["user", "owner"]).default("user"),
      phone: z.string().trim().optional(),
    })
    .superRefine((body, ctx) => {
      // Owners must give a mobile number so the station can be contacted.
      const digits = body.phone?.replace(/[\s-]/g, "");
      if (body.role === "owner" && !digits) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: FIELD_MESSAGES.PHONE_REQUIRED });
      } else if (digits && !PHONE_RE.test(digits)) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: FIELD_MESSAGES.PHONE_INVALID });
      }
    }),
});

export const loginSchema = z.object({
  body: z.object({
    email,
    password: z.string({ error: FIELD_MESSAGES.PASSWORD_REQUIRED }).min(1, FIELD_MESSAGES.PASSWORD_REQUIRED).max(1024),
  }),
});

const code = z
  .string({ error: FIELD_MESSAGES.CODE_INVALID })
  .trim()
  .regex(/^\d{6}$/, FIELD_MESSAGES.CODE_INVALID);

export const verifyEmailSchema = z.object({
  body: z.object({ email, code }),
});

export const resendCodeSchema = z.object({
  body: z.object({ email }),
});

export const forgotPasswordSchema = z.object({
  body: z.object({ email }),
});

export const verifyResetCodeSchema = z.object({
  body: z.object({ email, code }),
});

export const setPasswordSchema = z.object({
  body: z.object({ code, password: newPassword }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string({ error: FIELD_MESSAGES.PASSWORD_REQUIRED }).min(1, FIELD_MESSAGES.PASSWORD_REQUIRED).max(1024),
    newPassword,
  }),
});

export const resetPasswordSchema = z.object({
  body: z.object({
    email,
    resetToken: z.string({ error: "Your reset session expired. Start again." }).min(20).max(200),
    password: newPassword,
  }),
});

const googleAccessToken = z.string({ error: "Google sign-in did not work. Try again." }).min(1).max(4096);

export const googleLoginSchema = z.object({
  body: z.object({ accessToken: googleAccessToken }),
});

export const googleSignUpSchema = z.object({
  body: z.object({
    accessToken: googleAccessToken,
    role: z.enum(["user", "owner"]).default("user"),
  }),
});
