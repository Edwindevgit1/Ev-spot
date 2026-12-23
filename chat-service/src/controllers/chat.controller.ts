import { CHAT_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { SessionKind } from "@/models/conversation.model";
import type { ChatService } from "@/services/chat/chat.service";
import { ResponseHelper } from "@/utils/ResponseHelper";

export class ChatController {
  constructor(private _chat: ChatService) {}

  list = async (req: IHttpRequest) => ResponseHelper.success(StatusCode.OK, CHAT_MESSAGES.FETCHED, await this._chat.list(req.user!.userId));

  unread = async (req: IHttpRequest) => ResponseHelper.success(StatusCode.OK, CHAT_MESSAGES.FETCHED, { unread: await this._chat.unreadCount(req.user!.userId) });

  open = async (req: IHttpRequest) => {
    const { kind, sessionId } = req.body as { kind: SessionKind; sessionId: string };
    return ResponseHelper.success(StatusCode.OK, CHAT_MESSAGES.OPENED, { conversation: await this._chat.open(req.user!.userId, kind, sessionId) });
  };

  page = async (req: IHttpRequest) => ResponseHelper.success(StatusCode.OK, CHAT_MESSAGES.FETCHED, await this._chat.page(req.user!.userId, req.params.id!, req.query.get("before") ?? undefined));

  send = async (req: IHttpRequest) => {
    const { text, clientMessageId } = req.body as { text: string; clientMessageId: string };
    return ResponseHelper.success(StatusCode.CREATED, CHAT_MESSAGES.SENT, { message: await this._chat.send(req.user!.userId, req.params.id!, text, clientMessageId) });
  };

  read = async (req: IHttpRequest) => {
    await this._chat.markRead(req.user!.userId, req.params.id!);
    return ResponseHelper.success(StatusCode.OK, CHAT_MESSAGES.READ);
  };
}
