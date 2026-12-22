import type { ISendEmailRequestDTO } from "@/dtos/notification.dto";

export interface IEmailService {
  /** Throws EMAIL_NOT_SENT when the mail server refuses or does not answer. */
  send(message: ISendEmailRequestDTO): Promise<void>;
}
