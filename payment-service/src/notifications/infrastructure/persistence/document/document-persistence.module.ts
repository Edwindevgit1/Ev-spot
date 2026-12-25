import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { NotificationOutboxRepository } from "../notification-outbox.repository";
import { NotificationOutboxSchema, NotificationOutboxSchemaClass } from "./entities/notification-outbox.schema";
import { NotificationOutboxDocumentRepository } from "./repositories/notification-outbox.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: NotificationOutboxSchemaClass.name, schema: NotificationOutboxSchema }])],
  providers: [{ provide: NotificationOutboxRepository, useClass: NotificationOutboxDocumentRepository }],
  exports: [NotificationOutboxRepository],
})
export class DocumentNotificationPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(NotificationOutboxSchemaClass.name) private readonly notificationOutboxModel: Model<NotificationOutboxSchemaClass>) {}

  async onModuleInit(): Promise<void> {
    await this.notificationOutboxModel.init();
  }
}
