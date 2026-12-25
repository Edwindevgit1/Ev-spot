/** Fields that must never reach a log line, even by accident. A charger's key counts as a password. */
export const REDACTED_FIELDS = ["password", "token", "accessToken", "refreshToken", "key", "keyHash"];
