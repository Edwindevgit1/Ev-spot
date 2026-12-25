import { Module } from "@nestjs/common";
import { AccountsModule } from "../accounts/accounts.module";
import { ClientsModule } from "../clients/clients.module";
import { MailerModule } from "../mailer/mailer.module";
import { DocumentPasswordResetPersistenceModule } from "../password-resets/infrastructure/persistence/document/document-persistence.module";
import { DocumentPendingSignupPersistenceModule } from "../pending-signups/infrastructure/persistence/document/document-persistence.module";
import { DocumentSessionPersistenceModule } from "../sessions/infrastructure/persistence/document/document-persistence.module";
import { AdminAuthController } from "./admin-auth.controller";
import { AuthCookiesService } from "./auth-cookies.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { BcryptPasswordHasher } from "./bcrypt-password-hasher";
import { GoogleAuthController } from "./google-auth.controller";
import { InternalAuthController } from "./internal-auth.controller";
import { OtpService } from "./otp.service";
import { PasswordHasher } from "./password-hasher";
import { PasswordController } from "./password.controller";
import { SessionResponseService } from "./session-response.service";
import { TokenService } from "./token.service";

@Module({
  imports: [AccountsModule, ClientsModule, DocumentPasswordResetPersistenceModule, DocumentPendingSignupPersistenceModule, DocumentSessionPersistenceModule, MailerModule],
  controllers: [AuthController, AdminAuthController, GoogleAuthController, PasswordController, InternalAuthController],
  providers: [AuthService, AuthCookiesService, OtpService, SessionResponseService, TokenService, { provide: PasswordHasher, useClass: BcryptPasswordHasher }],
})
export class AuthModule {}
