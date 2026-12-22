/** The emails this service writes. The notification service sends them. */
export type { IMailer, MailMessage } from "@/interfaces/service/email/IMailer";
export { MemoryMailer } from "./memory.mailer";
export { NotificationServiceMailer } from "./notificationService.mailer";
export { passwordResetMail } from "./templates/passwordReset.mail";
export { verificationCodeMail } from "./templates/verificationCode.mail";
