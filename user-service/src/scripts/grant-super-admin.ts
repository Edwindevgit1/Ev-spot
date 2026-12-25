/*
 * Makes an existing admin account a super admin, or takes that away again with --revoke. Super admins can make drivers
 * admins and remove or block other admins. Create the admin account first (`npm run admin:create` in auth-service/).
 *
 *   npm run superadmin:grant -- you@example.com
 *   npm run superadmin:grant -- you@example.com --revoke
 */
import "reflect-metadata";
import mongoose from "mongoose";
import databaseConfig from "../database/config/database.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import { UserSchema, UserSchemaClass } from "../users/infrastructure/persistence/document/entities/user.schema";

async function main(): Promise<void> {
  const [rawEmail, flag] = process.argv.slice(2);
  if (!rawEmail) {
    console.error("Usage: npm run superadmin:grant -- <admin email> [--revoke]");
    process.exit(1);
  }
  const email = rawEmail.trim().toLowerCase();
  const grant = flag !== "--revoke";

  const { url } = databaseConfig() as DatabaseConfig;
  const connection = await mongoose.createConnection(url, { serverSelectionTimeoutMS: 10_000 }).asPromise();
  try {
    const users = connection.model(UserSchemaClass.name, UserSchema);
    const user = await users.findOneAndUpdate({ email, role: "admin" }, { $set: { superAdmin: grant } }, { returnDocument: "after" });
    if (!user) {
      console.error(`No admin account with ${email}. Nothing was changed.`);
      process.exitCode = 1;
    } else {
      console.log(`${email} is ${grant ? "now a super admin" : "no longer a super admin"} (database: ${connection.name}).`);
    }
  } finally {
    await connection.close();
  }
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
