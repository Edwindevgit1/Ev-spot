import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { NOTIFICATION_MESSAGES } from "../constants/messages";
import { Mailer } from "../mailer/mailer";
import { AppError } from "../utils/app-error";
import type { SendEmailDto } from "./dto/send-email.dto";

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly mailer: Mailer) {}

  /** Throws EMAIL_NOT_SENT when the mail server refuses or does not answer. */
  async send({ to, subject, text, html }: SendEmailDto): Promise<void> {
    try {
      await this.mailer.send({ to, subject, text, html });
    } catch (e) {
      // The address is the person's: the log says that it failed, not to whom.
      this.logger.error("Could not send an email", { reason: (e as Error).message });
      throw new AppError(NOTIFICATION_MESSAGES.EMAIL_NOT_SENT, HttpStatus.BAD_GATEWAY, ERROR_CODES.EMAIL_NOT_SENT);
    }
  }
}
