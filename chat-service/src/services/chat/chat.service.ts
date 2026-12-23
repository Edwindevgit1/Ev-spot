/*
 * Messages between the driver and the station owner of one booking or walk-in. Who those two are, and whether the session is
 * over, is the booking service's to say; everything said between them is kept here.
 */
import { ERROR_CODES } from "@/constants/errorCodes";
import { CHAT_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IConversationResponseDTO, IMessageResponseDTO } from "@/dtos/chat.dto";
import { AppError } from "@/errors/AppError";
import type { IBookingServiceClient } from "@/interfaces/service/booking/IBookingServiceClient";
import type { INotificationServiceClient } from "@/interfaces/service/notification/INotificationServiceClient";
import { toConversation, toMessage } from "@/mappers/chat.mapper";
import type { IConversation, SessionKind } from "@/models/conversation.model";
import type { IMessage } from "@/models/message.model";
import type { ConversationRepository } from "@/repositories/conversation.repository";
import type { MessageRepository } from "@/repositories/message.repository";
import type { LiveHub } from "@/services/live/liveHub";

const LIST_LIMIT = 50;
const PAGE_SIZE = 30;
const PREVIEW_LENGTH = 140;

export interface ConversationPage {
  conversation: IConversationResponseDTO;
  messages: IMessageResponseDTO[];
  hasMore: boolean;
  /** Can more be sent? Null when the booking service cannot say just now. */
  open: boolean | null;
}

export class ChatService {
  constructor(
    private _conversations: ConversationRepository,
    private _messages: MessageRepository,
    private _bookings: IBookingServiceClient,
    private _notifications: INotificationServiceClient,
    private _live: LiveHub,
  ) {}

  /** The conversation about a booking or walk-in, for its driver or its station owner. */
  async open(userId: string, kind: SessionKind, sessionId: string): Promise<IConversationResponseDTO> {
    const session = await this._bookings.session(kind, sessionId);
    // Somebody else's session is answered like one that does not exist.
    if (!session || (session.driverId !== userId && session.ownerId !== userId)) throw this.notFound();
    const conversation = await this._conversations.findOrCreate({
      kind,
      sessionId,
      driverId: session.driverId,
      ownerId: session.ownerId,
      driverName: session.driverName,
      stationName: session.stationName,
    });
    const unread = await this._messages.unreadByConversation(userId);
    return toConversation(conversation, userId, unread.get(conversation._id.toString()) ?? 0);
  }

  async list(userId: string): Promise<{ conversations: IConversationResponseDTO[]; unread: number }> {
    const [found, unread] = await Promise.all([this._conversations.listForUser(userId, LIST_LIMIT), this._messages.unreadByConversation(userId)]);
    return {
      conversations: found.map((c) => toConversation(c, userId, unread.get(c._id.toString()) ?? 0)),
      unread: [...unread.values()].reduce((sum, n) => sum + n, 0),
    };
  }

  async unreadCount(userId: string): Promise<number> {
    return await this._messages.countUnread(userId);
  }

  async page(userId: string, conversationId: string, before?: string): Promise<ConversationPage> {
    const conversation = await this.mine(userId, conversationId);
    const [{ messages, hasMore }, unread, open] = await Promise.all([
      this._messages.page(conversation._id, PAGE_SIZE, before),
      this._messages.unreadByConversation(userId),
      // Reading what was said does not depend on the booking service.
      this._bookings.session(conversation.kind, conversation.sessionId.toString()).then(
        (s) => !!s?.open,
        () => null,
      ),
    ]);
    return { conversation: toConversation(conversation, userId, unread.get(conversationId) ?? 0), messages: messages.map(toMessage), hasMore, open };
  }

  /** Stores a message and tells both people. Sending the same clientMessageId again returns the stored one. */
  async send(userId: string, conversationId: string, text: string, clientMessageId: string): Promise<IMessageResponseDTO> {
    const conversation = await this.mine(userId, conversationId);
    let message = await this._messages.findSent(conversation._id, userId, clientMessageId);
    if (!message) {
      const session = await this._bookings.session(conversation.kind, conversation.sessionId.toString());
      if (!session?.open) throw new AppError(CHAT_MESSAGES.CLOSED, StatusCode.CONFLICT, ERROR_CODES.CHAT_CLOSED);
      const recipientId = conversation.driverId.toString() === userId ? conversation.ownerId.toString() : conversation.driverId.toString();
      message = await this._messages.createOnce({ conversationId: conversation._id, senderId: userId, recipientId, text, clientMessageId });
    }
    // Each step below is safe to repeat, so a send that failed half way is completed by sending again.
    await this.announce(conversation, message);
    return toMessage(message);
  }

  async markRead(userId: string, conversationId: string): Promise<void> {
    const conversation = await this.mine(userId, conversationId);
    if (await this._messages.markRead(conversation._id, userId, new Date())) this._live.publish(userId, { type: "read", conversationId });
  }

  private async announce(conversation: IConversation, message: IMessage): Promise<void> {
    await this._conversations.setLastMessage(conversation._id, {
      messageId: message._id,
      senderId: message.senderId,
      text: message.text.slice(0, PREVIEW_LENGTH),
      createdAt: message.createdAt,
    });
    const event = { type: "message" as const, conversationId: conversation._id.toString(), message: toMessage(message) };
    const recipientId = message.recipientId.toString();
    this._live.publish(recipientId, event);
    this._live.publish(message.senderId.toString(), event);
    // One notice for a run of unread messages, not one for each. It never carries what was said.
    if (message.readAt === null && (await this._messages.isFirstUnread(message))) {
      const from = recipientId === conversation.driverId.toString() ? conversation.stationName : conversation.driverName;
      await this._notifications.deliver({
        key: `chat:${message._id.toString()}`,
        userId: recipientId,
        title: "New message",
        body: `${from} sent you a message. Open Messages to read it.`,
      });
    }
  }

  private async mine(userId: string, conversationId: string): Promise<IConversation> {
    const conversation = await this._conversations.findForParticipant(conversationId, userId);
    if (!conversation) throw this.notFound();
    return conversation;
  }

  private notFound(): AppError {
    return new AppError(CHAT_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
  }
}
