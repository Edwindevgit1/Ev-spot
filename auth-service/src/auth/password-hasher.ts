export abstract class PasswordHasher {
  abstract hash(plain: string): Promise<string>;

  /** With no hash it does the same work and answers false, so an unknown email takes as long as a wrong password. */
  abstract compare(plain: string, hashed?: string): Promise<boolean>;
}
