import { z } from "zod";
import { CHAT_MESSAGES } from "@/constants/messages";
import { SESSION_KINDS } from "@/models/conversation.model";
import { MAX_MESSAGE_LENGTH } from "@/models/message.model";

export const openConversationSchema = z.object({
  body: z.object({ kind: z.enum(SESSION_KINDS), sessionId: z.string().regex(/^[a-f0-9]{24}$/, "Not a valid id.") }).strict(),
});

export const sendMessageSchema = z.object({
  body: z
    .object({
      text: z.string().trim().min(1, CHAT_MESSAGES.EMPTY).max(MAX_MESSAGE_LENGTH, CHAT_MESSAGES.TOO_LONG),
      clientMessageId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, "Not a valid message id."),
    })
    .strict(),
});
