import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { LiveModule } from "../live/live.module";
import { ChatController } from "./chat.controller";
import { ChatService } from "./chat.service";
import { DocumentChatPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";

@Module({
  imports: [AuthModule, ClientsModule, DocumentChatPersistenceModule, LiveModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
