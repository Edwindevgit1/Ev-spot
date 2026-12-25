import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { UserRepository } from "../user.repository";
import { UserSchema, UserSchemaClass } from "./entities/user.schema";
import { prepareAccounts } from "./prepare-accounts";
import { UserDocumentRepository } from "./repositories/user.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: UserSchemaClass.name, schema: UserSchema }])],
  providers: [{ provide: UserRepository, useClass: UserDocumentRepository }],
  exports: [UserRepository],
})
export class DocumentUserPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(UserSchemaClass.name) private readonly userModel: Model<UserSchemaClass>) {}

  /** Before the service takes a request: one account per email rests on an index. */
  async onModuleInit(): Promise<void> {
    await this.userModel.init();
    await prepareAccounts(this.userModel);
  }
}
