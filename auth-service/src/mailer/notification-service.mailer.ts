import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { SERVICE_KEY_HEADER } from "../constants/routes";
import { traceHeaders } from "../utils/trace-context";
import { Mailer, type MailMessage } from "./mailer";

const TIMEOUT_MS = 10_000;

/**
 * Sends each email through the notification service (notification-service/), which owns the mail server settings. Throws
 * when it does not send: sign-up and the forgotten-password flow log that and go on (the page offers "send again"); a
 * signed-in request to set a password reports it.
 */
@Injectable()
export class NotificationServiceMailer extends Mailer {
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.notificationServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  async send(message: MailMessage): Promise<void> {
    const res = await fetch(`${this.baseUrl}/internal/emails`, {
      method: "POST",
      headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`The notification service did not send the email (status ${res.status})`);
  }
}
