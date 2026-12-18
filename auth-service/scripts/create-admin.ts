/*
 * Creates the first (or another) admin account. Admins cannot sign up through the API. Needs the user service running:
 * the account is created there, and its password here.
 *
 *   ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='a long passphrase' npm run admin:create
 *
 * Refuses an email that can already sign in, so it can never silently promote or reset a real user.
 */
import mongoose from "mongoose";
import { z } from "zod";
import ConnectDB from "@/config/db";
import { getEnv } from "@/config/env";
import { Credentials } from "@/models/credentials/credentials.model";
import { UserRepository } from "@/repositories/user/user.repository";
import { BcryptPasswordHasher } from "@/services/auth/bcryptPasswordHasher";
import { UserServiceClient } from "@/services/user/userService.client";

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
const env = getEnv();
const db = new ConnectDB();
await db.connect();
try {
  await Credentials.init();
  const users = new UserRepository(new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY));
  if (await users.existsByEmail(ADMIN_EMAIL)) {
    console.error(`An account with ${ADMIN_EMAIL} already exists. Nothing was changed.`);
    process.exitCode = 1;
  } else {
    const admin = await users.create({
      name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      role: "admin",
      passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(ADMIN_PASSWORD),
      emailVerified: true,
    });
    if (admin.role !== "admin") {
      // The user service already had a driver or owner with this email, which signed up but never finished.
      await Credentials.deleteOne({ _id: admin._id });
      console.error(`${ADMIN_EMAIL} belongs to an existing ${admin.role} account. Nothing was changed.`);
      process.exitCode = 1;
    } else {
      console.log(`Admin created: ${ADMIN_EMAIL} (database: ${mongoose.connection.name}, user service: ${env.USER_SERVICE_URL})`);
    }
  }
} finally {
  await db.disconnect();
}
