import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ConsoleMailer } from "./console.mailer";
import { Mailer } from "./mailer";
import { MemoryMailer } from "./memory.mailer";
import { SmtpMailer } from "./smtp.mailer";

export function createMailer(configService: ConfigService<AllConfigType>): Mailer {
  const environment = configService.getOrThrow("app.environment", { infer: true });
  const { host, ...settings } = configService.getOrThrow("mail", { infer: true });
  const smtp = host ? new SmtpMailer({ host, ...settings }) : null;
  // Tests without a mail server read the emails from memory. The end-to-end tests run their own mail server.
  if (environment === "test") return smtp ?? new MemoryMailer();
  // Development always prints the email to the terminal, even when SMTP sends the real one too.
  return new ConsoleMailer(smtp, environment !== "production");
}

@Module({
  providers: [{ provide: Mailer, inject: [ConfigService], useFactory: createMailer }],
  exports: [Mailer],
})
export class MailerModule {}
