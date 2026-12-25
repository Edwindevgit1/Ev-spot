import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ImportGateService } from "../legacy-import/import-gate.service";
import { WalletPlanPaymentsService } from "./wallet-plan-payments.service";

/** Finishes plan payments that a crash, or another service being down, left half done, on a timer. */
@Injectable()
export class WalletPlanSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(WalletPlanSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly walletPlanPaymentsService: WalletPlanPaymentsService,
    private readonly importGateService: ImportGateService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("payments.sweepIntervalMs", { infer: true });
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), intervalMs);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Never throws. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      // Never on records that are still being brought over: a payment whose plan is not here yet would look refused.
      if (!(await this.importGateService.isReady())) return true;
      const { finished, failed } = await this.walletPlanPaymentsService.recover();
      if (finished > 0 || failed > 0) this.logger.warn("Wallet plan payment sweep", { finished, failed });
    } catch (e) {
      this.logger.error("Wallet plan payment sweep failed", e);
    } finally {
      this.running = false;
    }
    return true;
  }
}
