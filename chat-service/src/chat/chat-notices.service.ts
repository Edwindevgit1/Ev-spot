import { Injectable, Logger } from "@nestjs/common";
import { NotificationClient } from "../clients/notification/notification.client";
import { ConversationRepository } from "./infrastructure/persistence/conversation.repository";
import { type ClaimedNotice, MessageRepository } from "./infrastructure/persistence/message.repository";

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 15 * 60_000;
/** About six hours of trying, with the waits above. */
export const NOTICE_MAX_ATTEMPTS = 30;
/** The notification service shows a notice for a day: an older one is not worth sending. */
export const NOTICE_EXPIRES_AFTER_MS = 24 * 60 * 60_000;
/** How long one worker has a notice. Longer than handing it over can take. */
const CLAIM_MS = 30_000;
const BATCH = 100;

/**
 * Hands over the notices that messages owe their recipients. Each is saved with its message, so none is lost while RabbitMQ
 * and the notification service are away; one that does not get there is tried again, waiting longer after each failure.
 * The key is the message's id, under which the notification service stores it once.
 */
@Injectable()
export class ChatNoticesService {
  private readonly logger = new Logger(ChatNoticesService.name);

  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly conversationRepository: ConversationRepository,
    private readonly notificationClient: NotificationClient,
  ) {}

  /** The first try for a message just sent. Never throws: a failed notice must not fail the message. */
  async deliver(messageId: string): Promise<void> {
    try {
      await this.deliverNext(messageId);
    } catch (e) {
      this.logger.error("Could not send or record a chat notice", e);
    }
  }

  /** Tries the notices that are due. Returns how many were looked at. */
  async deliverPending(limit = BATCH): Promise<number> {
    let looked = 0;
    while (looked < limit && (await this.deliverNext())) looked++;
    return looked;
  }

  private async deliverNext(messageId?: string): Promise<boolean> {
    const now = new Date();
    const claimed = await this.messageRepository.claimNotice(now, new Date(now.getTime() + CLAIM_MS), messageId);
    if (!claimed) return false;
    await this.send(claimed, now);
    return true;
  }

  private async send({ message, attempts }: ClaimedNotice, now: Date): Promise<void> {
    if (now.getTime() - message.createdAt.getTime() >= NOTICE_EXPIRES_AFTER_MS || attempts > NOTICE_MAX_ATTEMPTS) return await this.giveUp(message.id, attempts);
    // One notice for a run of unread messages, not one for each, and none for one already read.
    if (message.readAt !== null || !(await this.messageRepository.isFirstUnread(message))) return await this.messageRepository.dropNotice(message.id);
    const conversation = await this.conversationRepository.findForParticipant(message.conversationId, message.recipientId);
    if (!conversation) return await this.messageRepository.dropNotice(message.id);

    // It never carries what was said.
    const from = message.recipientId === conversation.driverId ? conversation.stationName : conversation.driverName;
    const taken = await this.notificationClient.deliver({
      key: `chat:${message.id}`,
      userId: message.recipientId,
      title: "New message",
      body: `${from} sent you a message. Open Messages to read it.`,
      createdAt: message.createdAt,
    });
    if (taken) return await this.messageRepository.noticeDelivered(message.id, new Date());
    if (attempts >= NOTICE_MAX_ATTEMPTS) return await this.giveUp(message.id, attempts);
    const wait = Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
    await this.messageRepository.retryNotice(message.id, new Date(Date.now() + wait));
  }

  private async giveUp(messageId: string, attempts: number): Promise<void> {
    this.logger.warn("A chat notice was given up on; the message itself is kept", { key: `chat:${messageId}`, attempts });
    await this.messageRepository.dropNotice(messageId);
  }
}
