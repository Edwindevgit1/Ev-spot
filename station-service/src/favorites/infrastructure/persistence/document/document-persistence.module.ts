import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { FavoriteStationRepository } from "../favorite-station.repository";
import { FavoriteStationSchema, FavoriteStationSchemaClass } from "./entities/favorite-station.schema";
import { FavoriteStationDocumentRepository } from "./repositories/favorite-station.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: FavoriteStationSchemaClass.name, schema: FavoriteStationSchema }])],
  providers: [{ provide: FavoriteStationRepository, useClass: FavoriteStationDocumentRepository }],
  exports: [FavoriteStationRepository],
})
export class DocumentFavoriteStationPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(FavoriteStationSchemaClass.name) private readonly favoriteStationModel: Model<FavoriteStationSchemaClass>) {}

  /** Before the service takes a request: one row per driver and station rests on an index. */
  async onModuleInit(): Promise<void> {
    await this.favoriteStationModel.init();
  }
}
