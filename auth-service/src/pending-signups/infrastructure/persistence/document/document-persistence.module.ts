import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { PendingSignupRepository } from "../pending-signup.repository";
import { PendingSignupSchema, PendingSignupSchemaClass } from "./entities/pending-signup.schema";
import { PendingSignupDocumentRepository } from "./repositories/pending-signup.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: PendingSignupSchemaClass.name, schema: PendingSignupSchema }])],
  providers: [{ provide: PendingSignupRepository, useClass: PendingSignupDocumentRepository }],
  exports: [PendingSignupRepository],
})
export class DocumentPendingSignupPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(PendingSignupSchemaClass.name) private readonly pendingSignupModel: Model<PendingSignupSchemaClass>) {}

  /** Before the service takes a request: one sign-up per email, and the end of old ones, rest on indexes. */
  async onModuleInit(): Promise<void> {
    await this.pendingSignupModel.init();
  }
}
