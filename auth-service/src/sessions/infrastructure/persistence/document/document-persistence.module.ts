import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { SessionRepository } from "../session.repository";
import { SessionSchema, SessionSchemaClass } from "./entities/session.schema";
import { SessionDocumentRepository } from "./repositories/session.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: SessionSchemaClass.name, schema: SessionSchema }])],
  providers: [{ provide: SessionRepository, useClass: SessionDocumentRepository }],
  exports: [SessionRepository],
})
export class DocumentSessionPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(SessionSchemaClass.name) private readonly sessionModel: Model<SessionSchemaClass>) {}

  /** Before the service takes a request: one session per token, and the end of old ones, rest on indexes. */
  async onModuleInit(): Promise<void> {
    await this.sessionModel.init();
  }
}
