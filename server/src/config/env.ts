import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4001),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/evspot"),
  /** Signs access tokens. At least 32 characters. Never commit the real value. */
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  ACCESS_TTL_MIN: z.coerce.number().int().positive().default(15),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  /** Exact origin(s) of the web apps, comma separated. Used for CORS with cookies. */
  CLIENT_URL: z.string().default("http://localhost:5173"),
});

// Fail fast: a service with a bad environment must not start.
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
  clientOrigins: parsed.data.CLIENT_URL.split(",").map((s) => s.trim()).filter(Boolean),
};
