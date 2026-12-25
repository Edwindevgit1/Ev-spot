import { Module } from "@nestjs/common";
import { CollectionsModule } from "../../../../database/collections.module";
import { BookingMetaRepository } from "../booking-meta.repository";
import { bookingMetaEntity } from "./entities/booking-meta.entity";
import { BookingMetaRelationalRepository } from "./repositories/booking-meta.repository";

@Module({
  imports: [CollectionsModule.forFeature([bookingMetaEntity])],
  providers: [{ provide: BookingMetaRepository, useClass: BookingMetaRelationalRepository }],
  exports: [BookingMetaRepository],
})
export class RelationalLegacyImportPersistenceModule {}
