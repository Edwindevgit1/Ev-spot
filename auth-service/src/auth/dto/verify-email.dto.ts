import { CodeField, EmailField } from "./fields";

/** The code of a sign-up, or of a password reset. */
export class VerifyEmailDto {
  @EmailField()
  email: string;

  @CodeField()
  code: string;
}
