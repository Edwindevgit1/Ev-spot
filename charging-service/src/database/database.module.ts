import { Global, Module } from "@nestjs/common";
import { DatabaseService } from "./database.service";

/** Global: one pool for the process. */
@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
