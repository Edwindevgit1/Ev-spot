import { z } from "zod";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES } from "../constants/limits";
import { TOP_UP_MESSAGES as M } from "../constants/messages";

const amount = z.number({ error: M.AMOUNT_INVALID }).int(M.AMOUNT_INVALID).min(MIN_TOPUP_RUPEES, M.AMOUNT_INVALID).max(MAX_TOPUP_RUPEES, M.AMOUNT_INVALID);

export const startTopUpSchema = z.object({ body: z.object({ amountRupees: amount }, { error: M.AMOUNT_INVALID }).strict() });
export const confirmTopUpSchema = z.object({
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, M.NOT_FOUND) }),
  body: z.object({ paymentId: z.string().min(1).max(100), signature: z.string().min(1).max(200) }).strict(),
});
