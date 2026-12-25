/*
 * Messages between the driver and the station owner of one booking or walk-in. Who those two are, and whether the session is
 * over, is the booking service's to say; everything said between them is kept here.
 */
import { HttpStatus, Injectable } from "@nestjs/common";
import { BookingClient } from "../clients/booking/booking.client";
import { NotificationClient } from "../clients/notification/notification.client";
import { ERROR_CODES } from "../constants/error-codes";
import { CHAT_MESSAGES } from "../constants/messages";
import { LiveHub } from "../live/live-hub.service";
import { AppError } from "../utils/app-error";
import { toConversationDto, toMessageDto } from "./chat.mapper";
import type { Conversation, SessionKind } from "./domain/conversation";
import type { Message } from "./domain/message";
import type { ConversationDto, ConversationListDto, ConversationPageDto } from "./dto/conversation.dto";
import type { MessageDto } from "./dto/message.dto";
import { ConversationRepository } from "./infrastructure/persistence/conversation.repository";
import { MessageRepository } from "./infrastructure/persistence/message.repository";

const LIST_LIMIT = 50;
const PAGE_SIZE = 30;
const PREVIEW_LENGTH = 140;

@Injectable()
export class ChatService {
  constructor(
    private readonly conversationRepository: ConversationRepository,
    private readonly messageRepository: MessageRepository,
    private readonly bookingClient: BookingClient,
    private readonly notificationClient: NotificationClient,
    private readonly liveHub: LiveHub,
  ) {}

  /** The conversation about a booking or walk-in, for its driver or its station owner. */
  async open(userId: string, kind: SessionKind, sessionId: string): Promise<ConversationDto> {
    const session = await this.bookingClient.session(kind, sessionId);
    // Somebody else's session is answered like one that does not exist.
    if (!session || (session.driverId !== userId && session.ownerId !== userId)) throw this.notFound();
    const conversation = await this.conversationRepository.findOrCreate({
      kind,
      sessionId,
      driverId: session.driverId,
      ownerId: session.ownerId,
      driverName: session.driverName,
      stationName: session.stationName,
    });
    const unread = await this.messageRepository.unreadByConversation(userId);
    return toConversationDto(conversation, userId, unread.get(conversation.id) ?? 0);
  }

  async list(userId: string): Promise<ConversationListDto> {
    const [found, unread] = await Promise.all([this.conversationRepository.listForUser(userId, LIST_LIMIT), this.messageRepository.unreadByConversation(userId)]);
    return {
      conversations: found.map((c) => toConversationDto(c, userId, unread.get(c.id) ?? 0)),
      unread: [...unread.values()].reduce((sum, n) => sum + n, 0),
    };
  }

  async unreadCount(userId: string): Promise<number> {
    return await this.messageRepository.countUnread(userId);
  }

  async page(userId: string, conversationId: string, before?: string): Promise<ConversationPageDto> {
    const conversation = await this.mine(userId, conversationId);
    const [{ messages, hasMore }, unread, open] = await Promise.all([
      this.messageRepository.page(conversation.id, PAGE_SIZE, before),
      this.messageRepository.unreadByConversation(userId),
      // Reading what was said does not depend on the booking service.
      this.bookingClient.session(conversation.kind, conversation.sessionId).then(
        (s) => !!s?.open,
        () => null,
      ),
    ]);
    return { conversation: toConversationDto(conversation, userId, unread.get(conversationId) ?? 0), messages: messages.map(toMessageDto), hasMore, open };
  }

  /** Stores a message and tells both people. Sending the same clientMessageId again returns the stored one. */
  async send(userId: string, conversationId: string, text: string, clientMessageId: string): Promise<MessageDto> {
    const conversation = await this.mine(userId, conversationId);
    let message = await this.messageRepository.findSent(conversation.id, userId, clientMessageId);
    if (!message) {
      const session = await this.bookingClient.session(conversation.kind, conversation.sessionId);
      if (!session?.open) throw new AppError(CHAT_MESSAGES.CLOSED, HttpStatus.CONFLICT, ERROR_CODES.CHAT_CLOSED);
      const recipientId = conversation.driverId === userId ? conversation.ownerId : conversation.driverId;
      message = await this.messageRepository.createOnce({ conversationId: conversation.id, senderId: userId, recipientId, text, clientMessageId });
    }
    // Each step below is safe to repeat, so a send that failed half way is completed by sending again.
    await this.announce(conversation, message);
    return toMessageDto(message);
  }

  async markRead(userId: string, conversationId: string): Promise<void> {
    const conversation = await this.mine(userId, conversationId);
    if (await this.messageRepository.markRead(conversation.id, userId, new Date())) this.liveHub.publish(userId, { type: "read", conversationId });
  }

  private async announce(conversation: Conversation, message: Message): Promise<void> {
    await this.conversationRepository.setLastMessage(conversation.id, {
      messageId: message.id,
      senderId: message.senderId,
      text: message.text.slice(0, PREVIEW_LENGTH),
      createdAt: message.createdAt,
    });
    const event = { type: "message" as const, conversationId: conversation.id, message: toMessageDto(message) };
    const recipientId = message.recipientId;
    this.liveHub.publish(recipientId, event);
    this.liveHub.publish(message.senderId, event);
    // One notice for a run of unread messages, not one for each. It never carries what was said.
    if (message.readAt === null && (await this.messageRepository.isFirstUnread(message))) {
      const from = recipientId === conversation.driverId ? conversation.stationName : conversation.driverName;
      await this.notificationClient.deliver({
        key: `chat:${message.id}`,
        userId: recipientId,
        title: "New message",
        body: `${from} sent you a message. Open Messages to read it.`,
      });
    }
  }

  private async mine(userId: string, conversationId: string): Promise<Conversation> {
    const conversation = await this.conversationRepository.findForParticipant(conversationId, userId);
    if (!conversation) throw this.notFound();
    return conversation;
  }

  private notFound(): AppError {
    return new AppError(CHAT_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
  }
}
