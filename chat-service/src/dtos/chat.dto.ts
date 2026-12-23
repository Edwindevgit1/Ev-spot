import type { SessionKind } from "@/models/conversation.model";

export interface IMessageResponseDTO {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  clientMessageId: string;
  createdAt: string;
}

/** A conversation as one of its two people sees it. */
export interface IConversationResponseDTO {
  id: string;
  kind: SessionKind;
  sessionId: string;
  /** Which of the two the reader is. */
  role: "driver" | "owner";
  /** Who they are talking to: the driver reads the station's name, the owner the driver's. */
  title: string;
  stationName: string;
  lastMessage?: { text: string; mine: boolean; createdAt: string };
  unread: number;
}
