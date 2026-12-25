import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { DirectoryModule } from "../directory/directory.module";
import { MapController } from "./map.controller";
import { NearbyStationsController } from "./nearby-stations.controller";
import { NearbyStationsService } from "./nearby-stations.service";

@Module({
  imports: [AuthModule, ClientsModule, DirectoryModule],
  controllers: [MapController, NearbyStationsController],
  providers: [NearbyStationsService],
})
export class MapModule {}
