import { Module } from "@nestjs/common";
import { ChargingRecordRepository } from "../charging-record.repository";
import { ChargingRecordRelationalRepository } from "./repositories/charging-record.repository";

@Module({
  providers: [{ provide: ChargingRecordRepository, useClass: ChargingRecordRelationalRepository }],
  exports: [ChargingRecordRepository],
})
export class RelationalChargingPersistenceModule {}
