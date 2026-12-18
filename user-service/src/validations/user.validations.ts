import { z } from "zod";
import { FIELD_MESSAGES } from "@/constants/messages";
import { ROLES } from "@/models/user/user.model";

/** 10 to 15 digits, optionally starting with +. Spaces and dashes are removed before the check. */
const PHONE_RE = /^\+?[0-9]{10,15}$/;

export const updateProfileSchema = z.object({
  body: z
    .object({
      name: z.string({ error: FIELD_MESSAGES.NAME_REQUIRED }).trim().min(2, FIELD_MESSAGES.NAME_REQUIRED).max(80, FIELD_MESSAGES.NAME_TOO_LONG).optional(),
      // An empty string means "remove my number".
      phone: z
        .string({ error: FIELD_MESSAGES.PHONE_INVALID })
        .transform((p) => p.replace(/[\s-]/g, ""))
        .refine((p) => p === "" || PHONE_RE.test(p), FIELD_MESSAGES.PHONE_INVALID)
        .optional(),
    })
    .strict(),
});

/** From the auth service, which has already checked the sign-up. Checked again here: this service owns the record. */
export const createAccountSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().max(254).email(FIELD_MESSAGES.EMAIL_INVALID),
    phone: z
      .string()
      .transform((p) => p.replace(/[\s-]/g, ""))
      .refine((p) => PHONE_RE.test(p), FIELD_MESSAGES.PHONE_INVALID)
      .optional(),
    role: z.enum(ROLES),
  }),
});
