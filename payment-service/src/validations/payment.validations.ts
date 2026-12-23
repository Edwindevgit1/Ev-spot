import { z } from "zod";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";

const id = z.string().regex(/^[a-f\d]{24}$/i, M.NOT_FOUND);

export const payFixedSchema = z.object({ body: z.object({ subscriptionId: id }).strict() });
export const verifyPaymentSchema = z.object({
  params: z.object({ id }),
  body: z.object({ providerPaymentId: z.string().min(1).max(100), signature: z.string().min(1).max(200) }).strict(),
});
export const testPaymentSchema = z.object({ params: z.object({ id }), body: z.object({ outcome: z.enum(["success", "failure"]) }).strict() });
