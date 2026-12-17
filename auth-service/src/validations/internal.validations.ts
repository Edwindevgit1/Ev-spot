import { z } from "zod";

export const revokeSessionsSchema = z.object({
  body: z.object({ userId: z.string().regex(/^[a-f0-9]{24}$/, "userId must be an account id.") }),
});
