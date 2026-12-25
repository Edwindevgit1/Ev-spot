import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { StationNoticesModule } from "../station-notices/station-notices.module";
import { AdminOwnersController } from "./admin-owners.controller";
import { AdminStationsController } from "./admin-stations.controller";
import { DocumentStationPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { StationsController } from "./stations.controller";
import { StationsService } from "./stations.service";

@Module({
  imports: [AuthModule, ClientsModule, DocumentStationPersistenceModule, StationNoticesModule],
  controllers: [StationsController, AdminStationsController, AdminOwnersController],
  providers: [StationsService],
})
export class StationsModule {}
