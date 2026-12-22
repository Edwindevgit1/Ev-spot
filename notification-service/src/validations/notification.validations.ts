import { z } from "zod";

export const createNotificationSchema = z.object({
  body: z.object({
    key: z.string().min(1).max(64),
    userId: z.string().regex(/^[a-f0-9]{24}$/, "userId must be an account id."),
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(500),
    createdAt: z.iso.datetime().optional(),
  }),
});

export const sendEmailSchema = z.object({
  body: z.object({
    to: z.string().trim().email().max(254),
    subject: z.string().min(1).max(200),
    text: z.string().min(1).max(20_000),
    html: z.string().min(1).max(50_000),
  }),
});
