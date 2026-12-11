import { z } from "zod";
import { agentContextSchema, objectId } from "../../agent/context/agentContext.js";

export const MAX_MESSAGE_CHARS = 1000;

const idParams = z.object({ id: objectId });

export const createConversationSchema = z.object({ body: z.object({}).strict().optional() });
export const listConversationsSchema = z.object({ query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }) });
export const getConversationSchema = z.object({ params: idParams, query: z.object({ before: objectId.optional() }) });
export const deleteConversationSchema = z.object({ params: idParams });

/** One driver turn. Strict: nothing else is accepted, and nothing here says who the driver is. */
export const postMessageSchema = z.object({
  params: idParams,
  body: z
    .object({
      text: z.string().trim().min(1, "Type a message.").max(MAX_MESSAGE_CHARS, `Keep it under ${MAX_MESSAGE_CHARS} characters.`),
      inputMode: z.enum(["text", "voice"]).default("text"),
      /** The client's id for this send (a UUID). Sending it again never creates a second message or answer. */
      clientMessageId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, "clientMessageId must be 8-64 letters, digits or dashes."),
      context: agentContextSchema.default({}),
    })
    .strict(),
});

export const selectStationSchema = z.object({ params: idParams, body: z.object({ stationId: objectId }).strict() });
