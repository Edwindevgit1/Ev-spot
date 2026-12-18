import { z } from "zod";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Must be an account id.");

/** Sent by the user service: one version of an account. */
export const accountSyncSchema = z.object({
  body: z.object({
    version: z.number().int().positive(),
    account: z.object({
      id,
      name: z.string().min(1).max(80),
      email: z.string().email().max(254),
      phone: z.string().max(16).optional(),
      role: z.enum(["user", "owner", "admin"]),
      ownerStatus: z.enum(["pending", "approved", "rejected"]).optional(),
      blocked: z.boolean(),
      superAdmin: z.boolean().optional(),
      emailVerified: z.boolean(),
      createdAt: z.iso.datetime(),
    }),
  }),
});
