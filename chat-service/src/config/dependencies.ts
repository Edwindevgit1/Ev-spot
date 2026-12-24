/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { ChatController } from "@/controllers/chat.controller";
import { HealthController } from "@/controllers/health.controller";
import { StreamController } from "@/controllers/stream.controller";
import { AuthMiddleware } from "@/middlewares/auth.middleware";
import { RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { ConversationRepository } from "@/repositories/conversation.repository";
import { MessageRepository } from "@/repositories/message.repository";
import { TokenService } from "@/services/auth/token.service";
import { BookingServiceClient } from "@/services/booking/bookingService.client";
import { ChatService } from "@/services/chat/chat.service";
import { LiveHub } from "@/services/live/liveHub";
import { NotificationServiceClient } from "@/services/notification/notificationService.client";
import { UserServiceClient } from "@/services/user/userService.client";
import { Logger } from "@/utils/logger";
import { NoticePublisher } from "@/utils/noticePublisher";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const noticePublisher = env.RABBITMQ_URL ? new NoticePublisher(env.RABBITMQ_URL, "chat", Logger) : undefined;
  const liveHub = new LiveHub();
  const chat = new ChatService(
    new ConversationRepository(),
    new MessageRepository(),
    new BookingServiceClient(env.BOOKING_SERVICE_URL, env.INTERNAL_SERVICE_KEY),
    new NotificationServiceClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY, noticePublisher),
    liveHub,
  );
  return {
    liveHub,
    chatController: new ChatController(chat),
    streamController: new StreamController(liveHub),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY)),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotChatDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and every route must share one LiveHub. */
export const getDependencies = (): Dependencies => (holder.__evspotChatDependencies ??= build(getEnv()));
