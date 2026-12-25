import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectConnection, MongooseModule } from "@nestjs/mongoose";
import type { Connection } from "mongoose";
import { ensureIndexes } from "../../../../database/ensure-indexes";
import { PaymentFiguresRepository } from "../payment-figures.repository";
import { PaymentMetaRepository } from "../payment-meta.repository";
import { PaymentRepository } from "../payment.repository";
import { PaymentMetaSchema, PaymentMetaSchemaClass } from "./entities/payment-meta.schema";
import { PAYMENT_SCHEMAS } from "./payment-schemas";
import { PaymentFiguresDocumentRepository } from "./repositories/payment-figures.repository";
import { PaymentMetaDocumentRepository } from "./repositories/payment-meta.repository";
import { PaymentDocumentRepository } from "./repositories/payment.repository";

@Module({
  imports: [MongooseModule.forFeature([...PAYMENT_SCHEMAS, { name: PaymentMetaSchemaClass.name, schema: PaymentMetaSchema }])],
  providers: [
    { provide: PaymentRepository, useClass: PaymentDocumentRepository },
    { provide: PaymentFiguresRepository, useClass: PaymentFiguresDocumentRepository },
    { provide: PaymentMetaRepository, useClass: PaymentMetaDocumentRepository },
  ],
  exports: [PaymentRepository, PaymentFiguresRepository, PaymentMetaRepository],
})
export class DocumentPaymentPersistenceModule implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** Before the service takes a request: that plan money is taken, recorded and counted once rests on unique indexes. */
  async onModuleInit(): Promise<void> {
    await ensureIndexes(this.connection, [...PAYMENT_SCHEMAS, { name: PaymentMetaSchemaClass.name }]);
  }
}
