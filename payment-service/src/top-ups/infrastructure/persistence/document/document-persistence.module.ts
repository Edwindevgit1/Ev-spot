import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectConnection, MongooseModule } from "@nestjs/mongoose";
import type { Connection } from "mongoose";
import { ensureIndexes } from "../../../../database/ensure-indexes";
import { WalletTopUpRepository } from "../wallet-top-up.repository";
import { WalletTopUpSchema, WalletTopUpSchemaClass } from "./entities/wallet-top-up.schema";
import { WalletTopUpDocumentRepository } from "./repositories/wallet-top-up.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: WalletTopUpSchemaClass.name, schema: WalletTopUpSchema }])],
  providers: [{ provide: WalletTopUpRepository, useClass: WalletTopUpDocumentRepository }],
  exports: [WalletTopUpRepository],
})
export class DocumentTopUpPersistenceModule implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** Before the service takes a request: that one payment fills one order rests on unique indexes. */
  async onModuleInit(): Promise<void> {
    await ensureIndexes(this.connection, [{ name: WalletTopUpSchemaClass.name }]);
  }
}
