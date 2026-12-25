import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { DocumentStationPersistenceModule } from "../stations/infrastructure/persistence/document/document-persistence.module";
import { StationNoticesRetryService } from "./station-notices-retry.service";
import { StationNoticesService } from "./station-notices.service";

@Module({
  imports: [ClientsModule, DocumentStationPersistenceModule],
  providers: [StationNoticesService, StationNoticesRetryService],
  exports: [StationNoticesService],
})
export class StationNoticesModule {}
