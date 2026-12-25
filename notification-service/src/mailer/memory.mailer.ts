import { Mailer, type MailMessage } from "./mailer";

/** Tests only: keeps every message so a test can read the code that was "emailed". */
export class MemoryMailer extends Mailer {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }

  /** The newest message sent to this address, or undefined. */
  lastTo(email: string): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === email);
  }
}
