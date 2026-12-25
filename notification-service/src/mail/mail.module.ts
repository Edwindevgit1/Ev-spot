import { Module } from "@nestjs/common";
import { MailerModule } from "../mailer/mailer.module";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";

@Module({
  imports: [MailerModule],
  controllers: [MailController],
  providers: [MailService],
})
export class MailModule {}
