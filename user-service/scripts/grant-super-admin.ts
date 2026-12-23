/*
 * Makes an existing admin account a super admin, or takes that away again with --revoke. Super admins can make drivers
 * admins and remove or block other admins. Create the admin account first (`npm run admin:create` in auth-service/).
 *
 *   npm run superadmin:grant -- you@example.com
 *   npm run superadmin:grant -- you@example.com --revoke
 */
import mongoose from "mongoose";
import ConnectDB from "@/config/db";
import { User } from "@/models/user/user.model";

const [rawEmail, flag] = process.argv.slice(2);
if (!rawEmail) {
  console.error("Usage: npm run superadmin:grant -- <admin email> [--revoke]");
  process.exit(1);
}
const email = rawEmail.trim().toLowerCase();
const grant = flag !== "--revoke";

const db = new ConnectDB();
await db.connect();
try {
  const user = await User.findOneAndUpdate({ email, role: "admin" }, { $set: { superAdmin: grant } }, { returnDocument: "after" });
  if (!user) {
    console.error(`No admin account with ${email}. Nothing was changed.`);
    process.exitCode = 1;
  } else {
    console.log(`${email} is ${grant ? "now a super admin" : "no longer a super admin"} (database: ${mongoose.connection.name}).`);
  }
} finally {
  await db.disconnect();
}
