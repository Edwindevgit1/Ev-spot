export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** What the rest of the app may ask of the mail system: send one message. */
export interface IMailer {
  send(message: MailMessage): Promise<void>;
}
