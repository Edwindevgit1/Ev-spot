/*
 * Creates the first (or another) admin account. Admins cannot sign up through the API.
 *
 *   ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='a long passphrase' npm run admin:create
 *
 * Refuses to touch an email that already exists, so it can never silently promote or reset a real user.
 */
import mongoose from "mongoose";
import { z } from "zod";
import ConnectDB from "../shared/config/db.js";
import { env } from "../shared/config/env.js";
import { UserRepository } from "../modules/auth/repositories/user/user.repository.js";
import { BcryptPasswordHasher } from "../modules/auth/services/auth/bcryptPasswordHasher.js";

const input = z
  .object({
    ADMIN_EMAIL: z.string().trim().toLowerCase().email("ADMIN_EMAIL must be a valid email."),
    ADMIN_NAME: z.string().trim().min(2, "ADMIN_NAME is required.").max(80),
    ADMIN_PASSWORD: z
      .string()
      .min(12, "ADMIN_PASSWORD must be at least 12 characters.")
      .refine((p) => Buffer.byteLength(p, "utf8") <= 72, "ADMIN_PASSWORD must be 72 bytes or fewer (bcrypt limit)."),
  })
  .safeParse(process.env);

if (!input.success) {
  for (const i of input.error.issues) console.error(`- ${i.message}`);
  process.exit(1);
}

const { ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD } = input.data;
const db = new ConnectDB();
await db.connect();
try {
  const users = new UserRepository();
  if (await users.existsByEmail(ADMIN_EMAIL)) {
    console.error(`An account with ${ADMIN_EMAIL} already exists. Nothing was changed.`);
    process.exitCode = 1;
  } else {
    await users.create({ name: ADMIN_NAME, email: ADMIN_EMAIL, passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(ADMIN_PASSWORD), role: "admin", emailVerified: true });
    console.log(`Admin created: ${ADMIN_EMAIL} (database: ${mongoose.connection.name}, env: ${env.NODE_ENV})`);
  }
} finally {
  await db.disconnect();
}
