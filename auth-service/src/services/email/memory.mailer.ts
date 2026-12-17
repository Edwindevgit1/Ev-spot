import type { IMailer, MailMessage } from "@/interfaces/service/email/IMailer";

/** Tests only: keeps every message so a test can read the code that was "emailed". */
export class MemoryMailer implements IMailer {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }

  /** The newest message sent to this address, or undefined. */
  lastTo(email: string): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === email);
  }
}
