import nodemailer, { type Transporter } from "nodemailer";
import type { IMailer, MailMessage } from "@/interfaces/service/email/IMailer";

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
}

/** Sends real email through an SMTP server (production). */
export class SmtpMailer implements IMailer {
  private _transport: Transporter;

  constructor(private _config: SmtpConfig) {
    this._transport = nodemailer.createTransport({
      host: _config.host,
      port: _config.port,
      secure: _config.port === 465,
      auth: _config.user ? { user: _config.user, pass: _config.pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this._transport.sendMail({ from: this._config.from, ...message });
  }
}
