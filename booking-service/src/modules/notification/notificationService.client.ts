import { NOTIFICATION_ROUTES, SERVICE_KEY_HEADER } from "../../shared/constants/routes";
import { Logger } from "../../shared/utils/logger";
import type { INotificationServiceClient } from "./INotificationServiceClient";
import type { INoticePublisher } from "../../utils/noticePublisher";
import { traceHeaders } from "../../utils/traceContext";

const TIMEOUT_MS = 3_000;

/** Calls the notification service with the internal service key. */
export class NotificationServiceClient implements INotificationServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
    /** RabbitMQ, when there is one. What it cannot take goes over HTTP. */
    private _publisher?: INoticePublisher,
  ) {}

  async deliver(notice: { key: string; userId: string; title: string; body: string; createdAt: Date }): Promise<boolean> {
    if (await this._publisher?.publish(notice)) return true;
    try {
      const res = await fetch(`${this._baseUrl}${NOTIFICATION_ROUTES.NOTIFICATIONS}`, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify({ ...notice, createdAt: notice.createdAt.toISOString() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) Logger.warn("The notification service did not take a notice; it is sent again later", { key: notice.key, status: res.status });
      return res.ok;
    } catch (e) {
      Logger.warn("Could not reach the notification service; the notice is sent again later", { key: notice.key, reason: (e as Error).name });
      return false;
    }
  }
}
