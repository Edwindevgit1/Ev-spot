import { Module } from "@nestjs/common";
import { RelationalChargerPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";

/** What ChargerGuard needs. They are registered with `npm run charger`, not over HTTP. */
@Module({
  imports: [RelationalChargerPersistenceModule],
  exports: [RelationalChargerPersistenceModule],
})
export class ChargersModule {}
