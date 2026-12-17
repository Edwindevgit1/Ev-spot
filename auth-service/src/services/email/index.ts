/** The emails this service sends. Moves behind the Notification service when that exists. */
export type { IMailer, MailMessage } from "@/interfaces/service/email/IMailer";
export { ConsoleMailer } from "./console.mailer";
export { MemoryMailer } from "./memory.mailer";
export { SmtpMailer, type SmtpConfig } from "./smtp.mailer";
export { passwordResetMail } from "./templates/passwordReset.mail";
export { verificationCodeMail } from "./templates/verificationCode.mail";
