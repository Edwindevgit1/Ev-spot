import { EmailField } from "./fields";

/** For another sign-up code, and for a password reset code. */
export class EmailDto {
  @EmailField()
  email: string;
}
