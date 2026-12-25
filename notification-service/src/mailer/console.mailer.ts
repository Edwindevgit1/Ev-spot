import { Mailer, type MailMessage } from "./mailer";

/**
 * Prints each mail to the terminal, then passes it on to `next` (the real sender, if one is configured).
 * With `echo` off, nothing is printed, so production codes never end up in the logs.
 */
export class ConsoleMailer extends Mailer {
  constructor(
    private readonly next: Mailer | null,
    private readonly echo: boolean,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    if (this.echo) {
      const status = this.next ? "sent by SMTP" : "NOT sent (no SMTP_HOST set)";
      console.log(`\n========== EMAIL ${status} ==========\nTo: ${message.to}\nSubject: ${message.subject}\n${message.text}\n`);
    }
    if (this.next) await this.next.send(message);
  }
}
