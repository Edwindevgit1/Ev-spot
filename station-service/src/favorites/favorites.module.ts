import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { DirectoryModule } from "../directory/directory.module";
import { FavoritesController } from "./favorites.controller";
import { FavoritesService } from "./favorites.service";
import { DocumentFavoriteStationPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";

@Module({
  imports: [AuthModule, DirectoryModule, DocumentFavoriteStationPersistenceModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
})
export class FavoritesModule {}
