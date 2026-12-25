import { Module } from "@nestjs/common";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The other EV Spot services this one calls. */
@Module({
  providers: [{ provide: UserClient, useClass: HttpUserClient }],
  exports: [UserClient],
})
export class ClientsModule {}
