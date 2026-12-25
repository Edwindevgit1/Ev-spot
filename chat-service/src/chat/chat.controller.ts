import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { CHAT_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { ChatService } from "./chat.service";
import { ConversationListDto, ConversationPageDto, OpenedConversationDto, UnreadDto } from "./dto/conversation.dto";
import { SentMessageDto } from "./dto/message.dto";
import { OpenConversationDto } from "./dto/open-conversation.dto";
import { SendMessageDto } from "./dto/send-message.dto";

@ApiCookieAuth()
@ApiTags("Chat")
@UseGuards(AuthGuard)
@Controller("chat")
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  /** The signed-in person's conversations. */
  @ApiResult(HttpStatus.OK, ConversationListDto)
  @Get("conversations")
  async list(@CurrentUser() user: JwtPayload) {
    return success(CHAT_MESSAGES.FETCHED, await this.chatService.list(user.userId));
  }

  /** Opens the conversation about one of their bookings or walk-ins. */
  @ApiResult(HttpStatus.OK, OpenedConversationDto)
  @RateLimit({ name: "open", limit: 60, windowMs: 60_000 })
  @Post("conversations")
  async open(@CurrentUser() user: JwtPayload, @Body() { kind, sessionId }: OpenConversationDto) {
    return success(CHAT_MESSAGES.OPENED, { conversation: await this.chatService.open(user.userId, kind, sessionId) });
  }

  /** One conversation and a page of its messages: the newest, or those before ?before=. */
  @ApiParam({ name: "id", type: String })
  @ApiQuery({ name: "before", required: false, type: String })
  @ApiResult(HttpStatus.OK, ConversationPageDto)
  @Get("conversations/:id")
  async page(@CurrentUser() user: JwtPayload, @Param("id") id: string, @Query("before") before?: string) {
    return success(CHAT_MESSAGES.FETCHED, await this.chatService.page(user.userId, id, before));
  }

  @ApiParam({ name: "id", type: String })
  @ApiResult(HttpStatus.CREATED, SentMessageDto)
  @RateLimit({ name: "send", limit: 60, windowMs: 60_000 })
  @Post("conversations/:id/messages")
  async send(@CurrentUser() user: JwtPayload, @Param("id") id: string, @Body() { text, clientMessageId }: SendMessageDto) {
    return success(CHAT_MESSAGES.SENT, { message: await this.chatService.send(user.userId, id, text, clientMessageId) });
  }

  @ApiParam({ name: "id", type: String })
  @ApiResult(HttpStatus.OK)
  @Patch("conversations/:id/read")
  async read(@CurrentUser() user: JwtPayload, @Param("id") id: string) {
    await this.chatService.markRead(user.userId, id);
    return success(CHAT_MESSAGES.READ);
  }

  /** How many messages the signed-in person has not read, for the badge. */
  @ApiResult(HttpStatus.OK, UnreadDto)
  @Get("unread")
  async unread(@CurrentUser() user: JwtPayload) {
    return success(CHAT_MESSAGES.FETCHED, { unread: await this.chatService.unreadCount(user.userId) });
  }
}
