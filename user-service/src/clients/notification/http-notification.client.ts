import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { NOTIFICATION_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { NoticePublisher } from "../../notices/notice.publisher";
import { traceHeaders } from "../../utils/trace-context";
import { type Notice, NotificationClient } from "./notification.client";

const TIMEOUT_MS = 3_000;

/** Calls the notification service with the internal service key. */
@Injectable()
export class HttpNotificationClient extends NotificationClient {
  private readonly logger = new Logger(HttpNotificationClient.name);
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(
    configService: ConfigService<AllConfigType>,
    /** RabbitMQ, when there is one. What it cannot take goes over HTTP. */
    private readonly noticePublisher: NoticePublisher,
  ) {
    super();
    this.baseUrl = configService.getOrThrow("clients.notificationServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  async deliver(notice: Notice): Promise<boolean> {
    if (await this.noticePublisher.publish(notice)) return true;
    try {
      const res = await fetch(`${this.baseUrl}${NOTIFICATION_ROUTES.NOTIFICATIONS}`, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
        body: JSON.stringify({ ...notice, createdAt: notice.createdAt.toISOString() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) this.logger.warn("The notification service did not take a notice; it is sent again later", { key: notice.key, status: res.status });
      return res.ok;
    } catch (e) {
      this.logger.warn("Could not reach the notification service; the notice is sent again later", { key: notice.key, reason: (e as Error).name });
      return false;
    }
  }
}
