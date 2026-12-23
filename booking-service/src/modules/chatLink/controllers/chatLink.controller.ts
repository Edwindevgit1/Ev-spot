import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ChatLinkService, ChatSessionKind } from "@/modules/chatLink/services/chatLink.service";
import { StatusCode } from "@/shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";

export class ChatLinkController {
  constructor(private _link: ChatLinkService) {}

  session = async (req: IHttpRequest) => {
    const session = await this._link.session(req.query.get("kind") as ChatSessionKind, req.query.get("id")!);
    return ResponseHelper.success(StatusCode.OK, "Session for the chat.", { session });
  };
}
