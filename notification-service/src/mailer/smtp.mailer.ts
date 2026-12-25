import nodemailer, { type Transporter } from "nodemailer";
import { Mailer, type MailMessage } from "./mailer";

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
}

/** Sends real email through an SMTP server (production). */
export class SmtpMailer extends Mailer {
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    super();
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.config.from, ...message });
  }
}
