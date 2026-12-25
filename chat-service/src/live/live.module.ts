import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { LiveHub } from "./live-hub.service";
import { LiveController } from "./live.controller";

@Module({
  imports: [AuthModule],
  controllers: [LiveController],
  providers: [LiveHub],
  exports: [LiveHub],
})
export class LiveModule {}
