import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiQuery, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { ChatLinkService } from "./chat-link.service";
import { ChatSessionQueryDto, ChatSessionWrapperDto } from "./dto/chat-link.dto";

/** For the chat service. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/chat")
export class ChatLinkController {
  constructor(private readonly chatLinkService: ChatLinkService) {}

  /** Who the driver and the owner of a booking or walk-in are. */
  @ApiResult(HttpStatus.OK, ChatSessionWrapperDto)
  @ApiQuery({ type: ChatSessionQueryDto })
  @Get("session")
  async session(@QueryFields() { kind, id }: ChatSessionQueryDto) {
    return success<ChatSessionWrapperDto>("Session for the chat.", { session: await this.chatLinkService.session(kind, id) });
  }
}
