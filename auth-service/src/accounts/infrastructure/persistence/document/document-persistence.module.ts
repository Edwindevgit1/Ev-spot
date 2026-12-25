import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { CredentialsRepository } from "../credentials.repository";
import { CredentialsSchema, CredentialsSchemaClass } from "./entities/credentials.schema";
import { CredentialsDocumentRepository } from "./repositories/credentials.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: CredentialsSchemaClass.name, schema: CredentialsSchema }])],
  providers: [{ provide: CredentialsRepository, useClass: CredentialsDocumentRepository }],
  exports: [CredentialsRepository],
})
export class DocumentCredentialsPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(CredentialsSchemaClass.name) private readonly credentialsModel: Model<CredentialsSchemaClass>) {}

  /** Before the service takes a request: one account per email rests on an index. */
  async onModuleInit(): Promise<void> {
    await this.credentialsModel.init();
  }
}
