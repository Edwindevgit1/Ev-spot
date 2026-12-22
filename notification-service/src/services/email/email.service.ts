import { ERROR_CODES } from "@/constants/errorCodes";
import { NOTIFICATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ISendEmailRequestDTO } from "@/dtos/notification.dto";
import { AppError } from "@/errors/AppError";
import type { IEmailService } from "@/interfaces/service/email/IEmailService";
import type { IMailer } from "@/interfaces/service/email/IMailer";
import { Logger } from "@/utils/logger";

export class EmailService implements IEmailService {
  constructor(private _mailer: IMailer) {}

  async send(message: ISendEmailRequestDTO): Promise<void> {
    try {
      await this._mailer.send(message);
    } catch (e) {
      // The address is the person's: the log says that it failed, not to whom.
      Logger.error("Could not send an email", { reason: (e as Error).message });
      throw new AppError(NOTIFICATION_MESSAGES.EMAIL_NOT_SENT, StatusCode.BAD_GATEWAY, ERROR_CODES.EMAIL_NOT_SENT);
    }
  }
}
