import { z } from "zod";
import { FIELD_MESSAGES } from "../../../shared/constants/messages.js";

const PHONE_RE = /^\+?[0-9]{10,15}$/;

export const updateProfileSchema = z.object({
  body: z
    .object({
      name: z.string({ error: FIELD_MESSAGES.NAME_REQUIRED }).trim().min(2, FIELD_MESSAGES.NAME_REQUIRED).max(80, FIELD_MESSAGES.NAME_TOO_LONG).optional(),
      // Spaces and dashes are removed. An empty string means "remove my number".
      phone: z
        .string({ error: FIELD_MESSAGES.PHONE_INVALID })
        .transform((p) => p.replace(/[\s-]/g, ""))
        .refine((p) => p === "" || PHONE_RE.test(p), FIELD_MESSAGES.PHONE_INVALID)
        .optional(),
    })
    .strict(),
});
