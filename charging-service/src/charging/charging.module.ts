import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ChargersModule } from "../chargers/chargers.module";
import { ClientsModule } from "../clients/clients.module";
import { ChargerController } from "./charger.controller";
import { ChargingController } from "./charging.controller";
import { ChargingService } from "./charging.service";
import { EnergyReporterService } from "./energy-reporter.service";
import { EnergyRetryService } from "./energy-retry.service";
import { RelationalChargingPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { OwnerChargingController } from "./owner-charging.controller";

@Module({
  imports: [AuthModule, ChargersModule, ClientsModule, RelationalChargingPersistenceModule],
  controllers: [ChargerController, ChargingController, OwnerChargingController],
  providers: [ChargingService, EnergyReporterService, EnergyRetryService],
})
export class ChargingModule {}
