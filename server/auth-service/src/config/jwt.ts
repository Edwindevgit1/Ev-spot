import { env } from "./env.js";

/** Central place for token settings, like db.ts is for the database. */
export const jwtConfig = {
  accessSecret: env.JWT_ACCESS_SECRET,
  accessExpiresInMinutes: env.ACCESS_TTL_MIN,
  refreshExpiresInDays: env.REFRESH_TTL_DAYS,
};
