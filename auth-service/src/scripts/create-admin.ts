/*
 * Creates the first (or another) admin account. Admins cannot sign up through the API. Needs the user service running:
 * the account is created there, and its password here.
 *
 *   ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='a long passphrase' npm run admin:create
 *
 * Refuses an email that can already sign in, so it can never silently promote or reset a real user.
 */
import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import mongoose from "mongoose";
import { AccountsService } from "../accounts/accounts.service";
import { CredentialsSchema, CredentialsSchemaClass } from "../accounts/infrastructure/persistence/document/entities/credentials.schema";
import { CredentialsDocumentRepository } from "../accounts/infrastructure/persistence/document/repositories/credentials.repository";
import { BcryptPasswordHasher } from "../auth/bcrypt-password-hasher";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import { HttpUserClient } from "../clients/user/http-user.client";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import { EMAIL } from "../utils/validators/patterns";

function readInput(): { email: string; name: string; password: string } {
  const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const name = (process.env.ADMIN_NAME ?? "").trim();
  const password = process.env.ADMIN_PASSWORD ?? "";
  const problems = [
    ...(EMAIL.test(email) ? [] : ["ADMIN_EMAIL must be a valid email."]),
    ...([...name].length < 2 ? ["ADMIN_NAME is required."] : [...name].length > 80 ? ["ADMIN_NAME must be at most 80 characters."] : []),
    ...([...password].length < 12 ? ["ADMIN_PASSWORD must be at least 12 characters."] : []),
    ...(Buffer.byteLength(password, "utf8") > 72 ? ["ADMIN_PASSWORD must be 72 bytes or fewer (bcrypt limit)."] : []),
  ];
  if (problems.length) {
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  return { email, name, password };
}

async function main(): Promise<void> {
  const { email, name, password } = readInput();
  const { url } = databaseConfig() as DatabaseConfig;
  const { userServiceUrl } = clientsConfig() as ClientsConfig;
  const configService = new ConfigService({ auth: authConfig(), clients: clientsConfig() });

  const connection = await mongoose.createConnection(url, { serverSelectionTimeoutMS: 10_000 }).asPromise();
  try {
    const credentialsModel = connection.model(CredentialsSchemaClass.name, CredentialsSchema);
    await credentialsModel.init();
    const credentials = new CredentialsDocumentRepository(credentialsModel);
    const accounts = new AccountsService(new HttpUserClient(configService), credentials);
    if (await accounts.existsByEmail(email)) {
      console.error(`An account with ${email} already exists. Nothing was changed.`);
      process.exitCode = 1;
      return;
    }
    const passwordHash = await new BcryptPasswordHasher(configService).hash(password);
    const admin = await accounts.create({ name, email, role: "admin", passwordHash, emailVerified: true });
    if (admin.role !== "admin") {
      // The user service already had a driver or owner with this email, which signed up but never finished.
      await credentials.remove(admin.id);
      console.error(`${email} belongs to an existing ${admin.role} account. Nothing was changed.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Admin created: ${email} (database: ${connection.name}, user service: ${userServiceUrl})`);
  } finally {
    await connection.close();
  }
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
