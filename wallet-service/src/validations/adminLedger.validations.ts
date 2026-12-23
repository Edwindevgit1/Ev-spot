import { z } from "zod";
import { ADMIN_MESSAGES } from "../constants/messages";
import { WALLET_TXN_TYPES } from "../models/wallet.model";

const bad = ADMIN_MESSAGES.LEDGER_FILTER_INVALID;
const whole = (max: number) =>
  z
    .string()
    .regex(/^\d+$/, bad)
    .transform(Number)
    .refine((v) => v >= 1 && v <= max, bad)
    .optional();

/** The admin payments ledger's query. Every field is optional; `limit` is 1 to 100 (default 50). */
export const ledgerQuery = z.object({
  type: z.enum(WALLET_TXN_TYPES, { error: bad }).optional(),
  direction: z.enum(["credit", "debit"], { error: bad }).optional(),
  limit: whole(100),
  cursor: z.string().max(200).optional(),
  page: whole(100_000),
});
