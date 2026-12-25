import { ApiProperty } from "@nestjs/swagger";
import { AccountDto } from "../../accounts/dto/account.dto";

/** What a request answers with. The session itself is in httpOnly cookies, never here. */
export class SignedInDto {
  @ApiProperty({ type: AccountDto })
  user: AccountDto;
}

/** Sign-up returns no session: the account is unverified until the code is entered. */
export class SignedUpDto {
  @ApiProperty()
  email: string;
}

/** Returned once the reset code is right. The client sends it back with the new password. */
export class ResetTokenDto {
  @ApiProperty()
  resetToken: string;
}

export class CredentialsDto {
  @ApiProperty()
  hasPassword: boolean;

  @ApiProperty()
  emailVerified: boolean;
}
