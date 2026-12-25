import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { NotificationsService } from "./notifications.service";

/** Hands notices that did not reach the notification service (it was down) over again, on a timer. */
@Injectable()
export class NotificationRelayService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(NotificationRelayService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("notifications.relayIntervalMs", { infer: true });
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), intervalMs);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.notificationsService.deliverPending();
    } catch (e) {
      this.logger.error("Notification relay pass failed", e);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
