import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { logSweepFailure } from "../sweeps/sweep-failure";
import { SweepTimer } from "../sweeps/sweep-timer";
import { EnergyPaymentService } from "./energy-payment.service";

/** Finishes, on a timer, the energy payments and owner payouts that a crash left half done (EnergyPaymentService.sweep). */
@Injectable()
export class EnergyPaymentReconcilerService extends SweepTimer {
  constructor(
    private readonly energyPaymentService: EnergyPaymentService,
    configService: ConfigService<AllConfigType>,
  ) {
    super(configService, "Energy payment sweep failed");
  }

  protected async pass(): Promise<void> {
    const { resumed, released, payouts, failed } = await this.energyPaymentService.sweep((f) => logSweepFailure(this.logger, f));
    if (resumed > 0 || released > 0 || payouts > 0 || failed > 0) this.logger.warn("Energy payment sweep", { resumed, released, payouts, failed });
  }
}
