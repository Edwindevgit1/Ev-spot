export const MAX_MESSAGE_LENGTH = 1000;

export class Message {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  text: string;
  /** The sender's own id for this message: sending it again stores nothing new. */
  clientMessageId: string;
  /** When the recipient saw it. Null until then. */
  readAt: Date | null;
  createdAt: Date;
}
