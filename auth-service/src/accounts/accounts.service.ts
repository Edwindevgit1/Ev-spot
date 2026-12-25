import { Injectable } from "@nestjs/common";
import { type AccountRecord, UserClient } from "../clients/user/user.client";
import { OBJECT_ID } from "../utils/validators/patterns";
import { Account } from "./domain/account";
import type { Credentials } from "./domain/credentials";
import { CredentialsRepository } from "./infrastructure/persistence/credentials.repository";

export type NewAccount = Pick<Account, "name" | "email" | "role" | "emailVerified"> & Partial<Pick<Account, "phone" | "passwordHash" | "googleId">>;

/** Emails are stored and matched in lowercase, so "Driver@X" and "driver@x" are the same account. */
const normalized = (email: string): string => email.trim().toLowerCase();

/** The account and its credentials, as one. */
const merge = (record: AccountRecord, credentials: Credentials): Account =>
  Object.assign(new Account(), {
    id: record.id,
    name: record.name,
    email: record.email,
    ...(record.phone ? { phone: record.phone } : {}),
    role: record.role,
    ...(record.ownerStatus ? { ownerStatus: record.ownerStatus } : {}),
    blocked: record.blocked,
    ...(record.superAdmin ? { superAdmin: true } : {}),
    createdAt: new Date(record.createdAt),
    ...(credentials.passwordHash ? { passwordHash: credentials.passwordHash } : {}),
    ...(credentials.googleId ? { googleId: credentials.googleId } : {}),
    emailVerified: credentials.emailVerified,
  });

/** Accounts: the credentials from this service's database, and the person from the user service. */
@Injectable()
export class AccountsService {
  constructor(
    private readonly userClient: UserClient,
    private readonly credentialsRepository: CredentialsRepository,
  ) {}

  /** With the password hash, for login and to tell whether a password exists. Never return it. */
  async findById(accountId: string): Promise<Account | null> {
    return await this.withRecord(await this.credentialsRepository.findById(accountId));
  }

  /** With the password hash, as findById. */
  async findByEmail(email: string): Promise<Account | null> {
    return await this.withRecord(await this.credentialsRepository.findByEmail(normalized(email)));
  }

  /** True when the email has credentials here, so it can sign in. */
  async existsByEmail(email: string): Promise<boolean> {
    return await this.credentialsRepository.existsByEmail(normalized(email));
  }

  /** Creates the account in the user service, then its credentials here. A second set for one account or email fails with code 11000. */
  async create({ name, email, phone, role, passwordHash, googleId, emailVerified }: NewAccount): Promise<Account> {
    // The user service returns the existing account for an email that has one: a sign-up that stopped half way is finished
    // here, and a second sign-up for a finished account fails on the unique credentials below.
    const record = await this.userClient.create({ name, email, ...(phone ? { phone } : {}), role });
    const credentials = await this.credentialsRepository.create({
      id: record.id,
      email: record.email,
      ...(passwordHash ? { passwordHash } : {}),
      ...(googleId ? { googleId } : {}),
      emailVerified,
    });
    return merge(record, credentials);
  }

  /** Stores the Google account ID on an existing account (first Google sign-in with that email). */
  async linkGoogleId(accountId: string, googleId: string): Promise<void> {
    await this.credentialsRepository.linkGoogleId(accountId, googleId);
  }

  async updatePassword(accountId: string, passwordHash: string): Promise<void> {
    await this.credentialsRepository.updatePassword(accountId, passwordHash);
  }

  /** Whether the account has a password and a verified email. Null when it has no credentials here. */
  async credentials(accountId: string): Promise<{ hasPassword: boolean; emailVerified: boolean } | null> {
    if (!OBJECT_ID.test(accountId)) return null;
    const found = await this.credentialsRepository.findById(accountId);
    return found ? { hasPassword: !!found.passwordHash, emailVerified: found.emailVerified } : null;
  }

  /** Credentials without an account in the user service count as no account. */
  private async withRecord(credentials: Credentials | null): Promise<Account | null> {
    if (!credentials) return null;
    const record = await this.userClient.getById(credentials.id);
    return record ? merge(record, credentials) : null;
  }
}
