import { Body, Controller, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { NOTIFICATION_MESSAGES } from "../constants/messages";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { SendEmailDto } from "./dto/send-email.dto";
import { MailService } from "./mail.service";

/** For the other EV Spot services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/emails")
export class MailController {
  constructor(private readonly mailService: MailService) {}

  /** The auth service sends its emails (sign-up and password codes) through here. */
  @ApiResult(HttpStatus.OK)
  @Post()
  async send(@Body() email: SendEmailDto) {
    await this.mailService.send(email);
    return success(NOTIFICATION_MESSAGES.EMAIL_SENT);
  }
}
