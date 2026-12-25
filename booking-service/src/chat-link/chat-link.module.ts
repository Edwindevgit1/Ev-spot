import { Module } from "@nestjs/common";
import { RelationalBookingPersistenceModule } from "../bookings/infrastructure/persistence/relational/relational-persistence.module";
import { ClientsModule } from "../clients/clients.module";
import { RelationalWalkInPersistenceModule } from "../walk-ins/infrastructure/persistence/relational/relational-persistence.module";
import { ChatLinkController } from "./chat-link.controller";
import { ChatLinkService } from "./chat-link.service";

@Module({
  imports: [ClientsModule, RelationalBookingPersistenceModule, RelationalWalkInPersistenceModule],
  controllers: [ChatLinkController],
  providers: [ChatLinkService],
})
export class ChatLinkModule {}
