/** Public entry point of the notifications module. Other modules import only from here. */
export type { IMailer, MailMessage } from "./interfaces/IMailer.js";
export { verificationCodeMail } from "./templates/verificationCode.mail.js";
export { passwordResetMail } from "./templates/passwordReset.mail.js";
export { SmtpMailer, type SmtpConfig } from "./services/mail/smtp.mailer.js";
export { ConsoleMailer } from "./services/mail/console.mailer.js";
export { MemoryMailer } from "./services/mail/memory.mailer.js";
