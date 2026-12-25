import { NewPasswordField, PasswordField } from "./fields";

/** Signed-in user changing a password they already have. */
export class ChangePasswordDto {
  @PasswordField()
  currentPassword: string;

  @NewPasswordField()
  newPassword: string;
}
