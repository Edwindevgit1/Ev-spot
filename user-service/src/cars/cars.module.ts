import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { UsersModule } from "../users/users.module";
import { AdminCarsController } from "./admin-cars.controller";
import { CarsController } from "./cars.controller";
import { CarsService } from "./cars.service";
import { DocumentCarPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { InternalCarsController } from "./internal-cars.controller";

@Module({
  imports: [AuthModule, DocumentCarPersistenceModule, UsersModule],
  controllers: [CarsController, AdminCarsController, InternalCarsController],
  providers: [CarsService],
})
export class CarsModule {}
