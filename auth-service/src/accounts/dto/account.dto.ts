import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { type Role, ROLES } from "../../roles/roles.enum";
import { OWNER_STATUSES, type OwnerStatus } from "../domain/account";

/** The signed-in person's own account. The same shape as the user service's profile. */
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

  @ApiPropertyOptional({ description: "Present (true) only for a super admin" })
  superAdmin?: boolean;

  @ApiProperty({ description: "False for a Google-only account that has not set one yet. The profile offers to set it" })
  hasPassword: boolean;
}
