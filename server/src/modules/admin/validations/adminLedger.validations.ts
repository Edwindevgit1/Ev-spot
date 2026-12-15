import { z } from "zod";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { WALLET_TXN_TYPES } from "../../wallet/models/wallet.model.js";

/** The admin payments ledger. Every field is optional; `limit` is 1 to 100 (default 50). */
export const ledgerQuerySchema = z.object({
  query: z.object({
    type: z.enum(WALLET_TXN_TYPES, { error: ADMIN_MESSAGES.LEDGER_FILTER_INVALID }).optional(),
    direction: z.enum(["credit", "debit"], { error: ADMIN_MESSAGES.LEDGER_FILTER_INVALID }).optional(),
    limit: z
      .string()
      .regex(/^\d+$/, ADMIN_MESSAGES.LEDGER_FILTER_INVALID)
      .optional()
      .refine((v) => v === undefined || (Number(v) >= 1 && Number(v) <= 100), ADMIN_MESSAGES.LEDGER_FILTER_INVALID),
    cursor: z.string().max(200).optional(),
    page: z
      .string()
      .regex(/^\d+$/, ADMIN_MESSAGES.LEDGER_FILTER_INVALID)
      .optional()
      .refine((v) => v === undefined || (Number(v) >= 1 && Number(v) <= 100_000), ADMIN_MESSAGES.LEDGER_FILTER_INVALID),
  }),
});
