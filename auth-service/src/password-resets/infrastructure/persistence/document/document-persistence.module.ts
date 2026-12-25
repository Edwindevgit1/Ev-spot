import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { PasswordResetRepository } from "../password-reset.repository";
import { PasswordResetSchema, PasswordResetSchemaClass } from "./entities/password-reset.schema";
import { PasswordResetDocumentRepository } from "./repositories/password-reset.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: PasswordResetSchemaClass.name, schema: PasswordResetSchema }])],
  providers: [{ provide: PasswordResetRepository, useClass: PasswordResetDocumentRepository }],
  exports: [PasswordResetRepository],
})
export class DocumentPasswordResetPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(PasswordResetSchemaClass.name) private readonly passwordResetModel: Model<PasswordResetSchemaClass>) {}

  /** Before the service takes a request: one reset per email, and the end of old ones, rest on indexes. */
  async onModuleInit(): Promise<void> {
    await this.passwordResetModel.init();
  }
}
