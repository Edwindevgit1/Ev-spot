/** How one account signs in. */
export class Credentials {
  /** The account's id in the user service. */
  id: string;
  /** Lowercase. Copied from the account when it is created, to find the credentials at login. */
  email: string;
  /** bcrypt hash. Absent for Google-only accounts. */
  passwordHash?: string;
  googleId?: string;
  emailVerified: boolean;
}
