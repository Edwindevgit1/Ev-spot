import { SERVICE_KEY_HEADER } from "@/constants/routes";
import type { IMailer, MailMessage } from "@/interfaces/service/email/IMailer";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 10_000;

/**
 * Sends each email through the notification service (notification-service/), which owns the mail server settings. Throws
 * when it does not send: sign-up and the forgotten-password flow log that and go on (the page offers "send again"); a
 * signed-in request to set a password reports it.
 */
export class NotificationServiceMailer implements IMailer {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async send(message: MailMessage): Promise<void> {
    const res = await fetch(`${this._baseUrl}/internal/emails`, {
      method: "POST",
      headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`The notification service did not send the email (status ${res.status})`);
  }
}
