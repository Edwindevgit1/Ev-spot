import { Module } from "@nestjs/common";
import { DocumentUserPersistenceModule } from "../users/infrastructure/persistence/document/document-persistence.module";
import { TokenService } from "./token.service";

/** What AuthGuard needs. A module whose controllers use the guard imports this one. */
@Module({
  imports: [DocumentUserPersistenceModule],
  providers: [TokenService],
  exports: [TokenService, DocumentUserPersistenceModule],
})
export class AuthModule {}
