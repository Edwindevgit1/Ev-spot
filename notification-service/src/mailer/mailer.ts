export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** What the rest of the app may ask of the mail system: send one message. */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
