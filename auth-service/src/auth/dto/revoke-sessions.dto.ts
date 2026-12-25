import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { OBJECT_ID } from "../../utils/validators/patterns";

export class RevokeSessionsDto {
  @ApiProperty({ example: "64b7f0c2a1b2c3d4e5f6a7b8" })
  @Matches(OBJECT_ID, { message: "userId must be an account id." })
  userId: string;
}
