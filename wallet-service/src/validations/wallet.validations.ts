import { z } from "zod";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES } from "../constants/limits";
import { WALLET_MESSAGES } from "../constants/messages";

export const topUpSchema = z.object({
  body: z
    .object(
      {
        amountRupees: z
          .number({ error: WALLET_MESSAGES.AMOUNT_INVALID })
          .int(WALLET_MESSAGES.AMOUNT_INVALID)
          .min(MIN_TOPUP_RUPEES, WALLET_MESSAGES.AMOUNT_INVALID)
          .max(MAX_TOPUP_RUPEES, WALLET_MESSAGES.AMOUNT_INVALID),
      },
      { error: WALLET_MESSAGES.AMOUNT_INVALID },
    )
    .strict(),
});
