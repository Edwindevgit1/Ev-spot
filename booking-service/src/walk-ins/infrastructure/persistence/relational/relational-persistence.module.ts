import { Module } from "@nestjs/common";
import { ClientsModule } from "../../../../clients/clients.module";
import { CollectionsModule } from "../../../../database/collections.module";
import { WalkInRepository } from "../walk-in.repository";
import { walkInEntity } from "./entities/walk-in.entity";
import { WalkInRelationalRepository } from "./repositories/walk-in.repository";

@Module({
  imports: [ClientsModule, CollectionsModule.forFeature([walkInEntity])],
  providers: [{ provide: WalkInRepository, useClass: WalkInRelationalRepository }],
  exports: [WalkInRepository],
})
export class RelationalWalkInPersistenceModule {}
