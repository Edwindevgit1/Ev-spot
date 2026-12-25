/** Fields that must never reach a log line, even by accident. */
export const REDACTED_FIELDS = ["password", "passwordHash", "token", "accessToken", "refreshToken", "resetToken", "code"];
