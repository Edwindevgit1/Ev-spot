import { NOTIFICATION_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import type { INotificationServiceClient, Notice } from "@/interfaces/service/notification/INotificationServiceClient";
import { Logger } from "@/utils/logger";
import type { INoticePublisher } from "@/utils/noticePublisher";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 3_000;

/** Best effort: a message is stored and shown in the chat whether or not this notice arrives. */
export class NotificationServiceClient implements INotificationServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
    /** RabbitMQ, when there is one. What it cannot take goes over HTTP. */
    private _publisher?: INoticePublisher,
  ) {}

  async deliver(notice: Notice): Promise<void> {
    if (await this._publisher?.publish(notice)) return;
    try {
      const res = await fetch(this._baseUrl + NOTIFICATION_ROUTES.NOTIFICATIONS, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify(notice),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) Logger.warn("The notification service did not take a notice", { key: notice.key, status: res.status });
    } catch (e) {
      Logger.warn("Could not reach the notification service", { key: notice.key, reason: (e as Error).name });
    }
  }
}
