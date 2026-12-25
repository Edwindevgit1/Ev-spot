import { type BeforeApplicationShutdown, Injectable, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { EnergyReporterService } from "./energy-reporter.service";

/** Readings the booking service has not taken yet (it was away, or this process stopped half way) are sent again: at startup, and on a timer. */
@Injectable()
export class EnergyRetryService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly energyReporterService: EnergyReporterService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("charging.reportRetryIntervalMs", { infer: true });
    if (!this.timer && intervalMs > 0) {
      this.timer = setInterval(() => void this.energyReporterService.sweep(), intervalMs);
      this.timer.unref();
    }
    void this.energyReporterService.sweep();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
