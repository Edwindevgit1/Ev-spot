import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { TokenService } from "./token.service";

/** What AuthGuard needs. A module whose controllers use the guard imports this one. */
@Module({
  imports: [ClientsModule],
  providers: [TokenService],
  exports: [TokenService, ClientsModule],
})
export class AuthModule {}
