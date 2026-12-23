import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { ChatMessage, ChatSessionKind, Conversation, ConversationPage } from "../types/chat.types";

export async function getConversations(): Promise<{ conversations: Conversation[]; unread: number }> {
  const res = await api.get<ApiEnvelope<{ conversations: Conversation[]; unread: number }>>(API_ROUTES.CHAT.CONVERSATIONS);
  return res.data.data!;
}

/** Quiet: a badge that cannot be counted shows nothing, not an error. */
export async function getUnreadMessageCount(): Promise<number> {
  const res = await api.get<ApiEnvelope<{ unread: number }>>(API_ROUTES.CHAT.UNREAD, { quiet: true });
  return res.data.data!.unread;
}

/** The conversation about a booking or walk-in, made on first use. */
export async function openConversation(kind: ChatSessionKind, sessionId: string): Promise<Conversation> {
  const res = await api.post<ApiEnvelope<{ conversation: Conversation }>>(API_ROUTES.CHAT.CONVERSATIONS, { kind, sessionId });
  return res.data.data!.conversation;
}

export async function getConversation(id: string, before?: string): Promise<ConversationPage> {
  const res = await api.get<ApiEnvelope<ConversationPage>>(API_ROUTES.CHAT.conversation(id), { params: before ? { before } : undefined });
  return res.data.data!;
}

/** Sending the same clientMessageId again stores nothing new, so a retry is safe. */
export async function sendMessage(id: string, text: string, clientMessageId: string): Promise<ChatMessage> {
  const res = await api.post<ApiEnvelope<{ message: ChatMessage }>>(API_ROUTES.CHAT.messages(id), { text, clientMessageId });
  return res.data.data!.message;
}

export async function markConversationRead(id: string): Promise<void> {
  await api.patch(API_ROUTES.CHAT.read(id), undefined, { quiet: true });
}
