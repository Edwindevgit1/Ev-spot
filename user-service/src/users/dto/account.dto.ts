import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { type Role, ROLES } from "../../roles/roles.enum";
import { OWNER_STATUSES, type OwnerStatus } from "../domain/user";

/** What a request answers with. */

/** The signed-in person's own account. The same shape as the auth service's. */
export class ProfileDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiPropertyOptional({ enum: OWNER_STATUSES })
  ownerStatus?: OwnerStatus;

  @ApiPropertyOptional({ description: "Present (true) only for a super admin" })
  superAdmin?: boolean;

  @ApiProperty({ description: "False for a Google-only account that has not set one yet" })
  hasPassword: boolean;
}

export class OwnProfileDto {
  @ApiProperty({ type: ProfileDto })
  user: ProfileDto;
}

/** An account as admins and the other EV Spot services see it: everything but the credentials. */
export class AccountDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiPropertyOptional({ enum: OWNER_STATUSES })
  ownerStatus?: OwnerStatus;

  @ApiProperty()
  blocked: boolean;

  @ApiPropertyOptional({ description: "Present (true) only for a super admin" })
  superAdmin?: boolean;

  @ApiProperty()
  emailVerified: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class OneAccountDto {
  @ApiProperty({ type: AccountDto })
  account: AccountDto;
}

export class CreatedAccountDto extends OneAccountDto {
  @ApiProperty({ description: "False when an account with this email already existed: it is returned unchanged" })
  created: boolean;
}

export class AccountsDto {
  @ApiProperty({ type: [AccountDto] })
  accounts: AccountDto[];
}

export class AccountOverviewDto {
  @ApiProperty()
  drivers: number;

  @ApiProperty()
  owners: number;

  @ApiProperty()
  newDrivers: number;

  @ApiProperty({ type: [AccountDto] })
  recent: AccountDto[];
}

export class UserDto {
  @ApiProperty({ type: AccountDto })
  user: AccountDto;
}

export class UsersDto {
  @ApiProperty({ type: [AccountDto] })
  users: AccountDto[];
}

export class OwnerAccountDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiProperty({ enum: OWNER_STATUSES })
  ownerStatus: OwnerStatus;

  @ApiProperty()
  blocked: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class OwnerDto {
  @ApiProperty({ type: OwnerAccountDto })
  owner: OwnerAccountDto;
}

export class OwnersDto {
  @ApiProperty({ type: [OwnerAccountDto] })
  owners: OwnerAccountDto[];
}
