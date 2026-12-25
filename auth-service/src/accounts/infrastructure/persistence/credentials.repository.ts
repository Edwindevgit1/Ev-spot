import type { Credentials } from "../../domain/credentials";

/** This service's own part of an account: how it signs in. Only database operations, no business rules. */
export abstract class CredentialsRepository {
  abstract findById(accountId: string): Promise<Credentials | null>;

  /** The email in lowercase. */
  abstract findByEmail(email: string): Promise<Credentials | null>;

  abstract existsByEmail(email: string): Promise<boolean>;

  /** A second set for one account, email or Google account fails with code 11000. */
  abstract create(data: Credentials): Promise<Credentials>;

  abstract linkGoogleId(accountId: string, googleId: string): Promise<void>;

  abstract updatePassword(accountId: string, passwordHash: string): Promise<void>;

  abstract remove(accountId: string): Promise<void>;
}
