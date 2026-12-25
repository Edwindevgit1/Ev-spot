import { type BeforeApplicationShutdown, Injectable, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { StationNoticesService } from "./station-notices.service";

/** Notices the notification service has not taken yet (it was down, or this process stopped half way) are sent again: at startup, and on a timer. */
@Injectable()
export class StationNoticesRetryService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly stationNoticesService: StationNoticesService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("stationNotices.retryIntervalMs", { infer: true });
    if (!this.timer && intervalMs > 0) {
      this.timer = setInterval(() => void this.stationNoticesService.sweep(), intervalMs);
      this.timer.unref();
    }
    void this.stationNoticesService.sweep();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
