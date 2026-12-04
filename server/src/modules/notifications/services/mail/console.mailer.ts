import type { IMailer, MailMessage } from "../../interfaces/IMailer.js";

/**
 * Prints each mail to the terminal, then passes it on to `next` (the real sender, if one is configured).
 * With `echo` off, nothing is printed, so production codes never end up in the logs.
 */
export class ConsoleMailer implements IMailer {
  constructor(
    private _next: IMailer | null,
    private _echo: boolean,
  ) {}

  async send(message: MailMessage): Promise<void> {
    if (this._echo) {
      const status = this._next ? "sent by SMTP" : "NOT sent (no SMTP_HOST set)";
      console.log(
        `\n========== EMAIL ${status} ==========\nTo: ${message.to}\nSubject: ${message.subject}\n${message.text}\n`,
      );
    }
    if (this._next) await this._next.send(message);
  }
}
