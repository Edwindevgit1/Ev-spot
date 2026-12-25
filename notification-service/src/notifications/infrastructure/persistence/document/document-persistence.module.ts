import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { NotificationRepository } from "../notification.repository";
import { NotificationSchema, NotificationSchemaClass } from "./entities/notification.schema";
import { NotificationDocumentRepository } from "./repositories/notification.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: NotificationSchemaClass.name, schema: NotificationSchema }])],
  providers: [{ provide: NotificationRepository, useClass: NotificationDocumentRepository }],
  exports: [NotificationRepository],
})
export class DocumentNotificationPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(NotificationSchemaClass.name) private readonly notificationModel: Model<NotificationSchemaClass>) {}

  /** Before the service takes a request: each notice stored once, and old ones removed, rest on the indexes. */
  async onModuleInit(): Promise<void> {
    await this.notificationModel.init();
  }
}
