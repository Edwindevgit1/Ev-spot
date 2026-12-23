export type ChatSessionKind = "booking" | "walk_in";

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  clientMessageId: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  kind: ChatSessionKind;
  sessionId: string;
  /** Which of the two the signed-in person is. */
  role: "driver" | "owner";
  /** Who they are talking to. */
  title: string;
  stationName: string;
  lastMessage?: { text: string; mine: boolean; createdAt: string };
  unread: number;
}

export interface ConversationPage {
  conversation: Conversation;
  messages: ChatMessage[];
  hasMore: boolean;
  /** Can more be sent? Null when it cannot be told just now. */
  open: boolean | null;
}
