import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ChatNoticesService } from "./chat-notices.service";

/** Tries the notices that are waiting again: at startup, which covers what a stopped process left, and on a timer. */
@Injectable()
export class ChatNoticesRelayService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ChatNoticesRelayService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly chatNoticesService: ChatNoticesService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("notifications.relayIntervalMs", { infer: true });
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), intervalMs);
    this.timer.unref();
    void this.runOnce();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.chatNoticesService.deliverPending();
    } catch (e) {
      this.logger.error("Notification relay pass failed", e);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
