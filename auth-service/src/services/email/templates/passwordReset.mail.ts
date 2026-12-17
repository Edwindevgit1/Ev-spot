import type { MailMessage } from "@/interfaces/service/email/IMailer";

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The email that carries a password reset code. Plain text and HTML, so every mail client shows it. */
export const passwordResetMail = (to: string, name: string, code: string, expiresInMinutes: number, kind: "reset" | "set" = "reset"): MailMessage => {
  const action = kind === "set" ? "set your" : "reset your";
  const subject = kind === "set" ? "set-password code" : "reset code";
  const greeting = `Hi ${name},`;
  const expiry = `${expiresInMinutes} ${expiresInMinutes === 1 ? "minute" : "minutes"}`;
  const text = [
    greeting,
    "",
    `Your EV Spot password ${kind === "set" ? "setup" : "reset"} code is: ${code}`,
    "",
    `It expires in ${expiry}. If you did not ask to ${action} password, ignore this email. Your password has not changed.`,
  ].join("\n");
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e7e5e4;border-radius:16px;padding:28px">
    <p style="margin:0 0 12px;font-size:15px">${escapeHtml(greeting)}</p>
    <p style="margin:0 0 16px;font-size:15px">Use this code to ${action} EV Spot password:</p>
    <p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:8px;font-family:Menlo,Consolas,monospace">${escapeHtml(code)}</p>
    <p style="margin:0;font-size:13px;color:#57534e">It expires in ${expiry}. If you did not ask to ${action} password, ignore this email. Your password has not changed.</p>
  </div>
</body></html>`;
  return { to, subject: `Your EV Spot ${subject}: ${code}`, text, html };
};
