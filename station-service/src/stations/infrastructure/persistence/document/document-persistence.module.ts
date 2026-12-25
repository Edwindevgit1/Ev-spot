import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { StationRepository } from "../station.repository";
import { StationCounterSchema, StationCounterSchemaClass } from "./entities/station-counter.schema";
import { StationSchema, StationSchemaClass } from "./entities/station.schema";
import { prepareStations } from "./prepare-stations";
import { StationDocumentRepository } from "./repositories/station.repository";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: StationSchemaClass.name, schema: StationSchema },
      { name: StationCounterSchemaClass.name, schema: StationCounterSchema },
    ]),
  ],
  providers: [{ provide: StationRepository, useClass: StationDocumentRepository }],
  exports: [StationRepository],
})
export class DocumentStationPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(StationSchemaClass.name) private readonly stationModel: Model<StationSchemaClass>) {}

  /** Before the service takes a request: one station per code rests on an index. */
  async onModuleInit(): Promise<void> {
    await this.stationModel.init();
    await prepareStations(this.stationModel);
  }
}
