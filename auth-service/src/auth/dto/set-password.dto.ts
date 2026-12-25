import { CodeField, NewPasswordField } from "./fields";

/** Signed-in Google user choosing a first password. The code was emailed by the set-password code step. */
export class SetPasswordDto {
  @CodeField()
  code: string;

  @NewPasswordField()
  password: string;
}
