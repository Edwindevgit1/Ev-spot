import { Module, type OnModuleInit } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { CarRepository } from "../car.repository";
import { CarSchema, CarSchemaClass } from "./entities/car.schema";
import { CarDocumentRepository } from "./repositories/car.repository";

@Module({
  imports: [MongooseModule.forFeature([{ name: CarSchemaClass.name, schema: CarSchema }])],
  providers: [{ provide: CarRepository, useClass: CarDocumentRepository }],
  exports: [CarRepository],
})
export class DocumentCarPersistenceModule implements OnModuleInit {
  constructor(@InjectModel(CarSchemaClass.name) private readonly carModel: Model<CarSchemaClass>) {}

  async onModuleInit(): Promise<void> {
    await this.carModel.init();
  }
}
