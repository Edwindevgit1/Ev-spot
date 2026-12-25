/** Fields that must never reach a log line, even by accident. */
export const REDACTED_FIELDS = ["password", "token", "accessToken", "refreshToken", "text", "html", "subject", "to"];
