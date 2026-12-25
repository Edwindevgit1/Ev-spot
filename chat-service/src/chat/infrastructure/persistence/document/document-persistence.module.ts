import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { ConversationRepository } from "../conversation.repository";
import { MessageRepository } from "../message.repository";
import { ConversationSchema, ConversationSchemaClass } from "./entities/conversation.schema";
import { MessageSchema, MessageSchemaClass } from "./entities/message.schema";
import { ConversationDocumentRepository } from "./repositories/conversation.repository";
import { MessageDocumentRepository } from "./repositories/message.repository";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ConversationSchemaClass.name, schema: ConversationSchema },
      { name: MessageSchemaClass.name, schema: MessageSchema },
    ]),
  ],
  providers: [
    { provide: ConversationRepository, useClass: ConversationDocumentRepository },
    { provide: MessageRepository, useClass: MessageDocumentRepository },
  ],
  exports: [ConversationRepository, MessageRepository],
})
export class DocumentChatPersistenceModule implements OnModuleInit {
  constructor(
    @InjectModel(ConversationSchemaClass.name) private readonly conversationModel: Model<ConversationSchemaClass>,
    @InjectModel(MessageSchemaClass.name) private readonly messageModel: Model<MessageSchemaClass>,
  ) {}

  /** Before the service takes a request: one conversation per session, and each message stored once, rest on the indexes. */
  async onModuleInit(): Promise<void> {
    await Promise.all([this.conversationModel.init(), this.messageModel.init()]);
  }
}
