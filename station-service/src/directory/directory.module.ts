import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { DocumentStationPersistenceModule } from "../stations/infrastructure/persistence/document/document-persistence.module";
import { InternalStationController } from "./internal-station.controller";
import { OwnerStanding } from "./owner-standing";
import { RemoteOwnerStanding } from "./remote-owner-standing";
import { StationDirectoryService } from "./station-directory.service";
import { StationOperationsService } from "./station-operations.service";

/** What drivers can see and book. */
@Module({
  imports: [ClientsModule, DocumentStationPersistenceModule],
  controllers: [InternalStationController],
  providers: [StationDirectoryService, StationOperationsService, { provide: OwnerStanding, useClass: RemoteOwnerStanding }],
  exports: [StationDirectoryService],
})
export class DirectoryModule {}
