import { z } from "zod";

export const chatSessionSchema = z.object({
  query: z.object({ kind: z.enum(["booking", "walk_in"]), id: z.string().regex(/^[a-f0-9]{24}$/, "Not a valid id.") }),
});
