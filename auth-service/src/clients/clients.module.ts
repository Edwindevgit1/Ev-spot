import { Module } from "@nestjs/common";
import { GoogleVerifier } from "./google/google-verifier";
import { HttpGoogleVerifier } from "./google/http-google-verifier";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The user service, and Google. */
@Module({
  providers: [
    { provide: UserClient, useClass: HttpUserClient },
    { provide: GoogleVerifier, useClass: HttpGoogleVerifier },
  ],
  exports: [UserClient, GoogleVerifier],
})
export class ClientsModule {}
