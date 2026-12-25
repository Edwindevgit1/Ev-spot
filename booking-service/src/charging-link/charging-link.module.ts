import { Module } from "@nestjs/common";
import { BookingsModule } from "../bookings/bookings.module";
import { ClientsModule } from "../clients/clients.module";
import { WalkInsModule } from "../walk-ins/walk-ins.module";
import { ChargingLinkController } from "./charging-link.controller";
import { ChargingLinkService } from "./charging-link.service";

@Module({
  imports: [BookingsModule, ClientsModule, WalkInsModule],
  controllers: [ChargingLinkController],
  providers: [ChargingLinkService],
})
export class ChargingLinkModule {}
