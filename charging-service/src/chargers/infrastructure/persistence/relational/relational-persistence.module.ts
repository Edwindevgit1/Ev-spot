import { Module } from "@nestjs/common";
import { ChargerRepository } from "../charger.repository";
import { ChargerRelationalRepository } from "./repositories/charger.repository";

@Module({
  providers: [{ provide: ChargerRepository, useClass: ChargerRelationalRepository }],
  exports: [ChargerRepository],
})
export class RelationalChargerPersistenceModule {}
