import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { CHAT_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { MAX_MESSAGE_LENGTH } from "../domain/message";

@Strict()
export class SendMessageDto {
  @ApiProperty({ example: "I am running 10 minutes late", maxLength: MAX_MESSAGE_LENGTH })
  @MaxText(MAX_MESSAGE_LENGTH, CHAT_MESSAGES.TOO_LONG)
  @MinText(1, CHAT_MESSAGES.EMPTY)
  @IsString()
  @Trim()
  text: string;

  @ApiProperty({ example: "client-msg-1", description: "The sender's own id for this message: sending it again stores nothing new" })
  @Matches(/^[A-Za-z0-9-]{8,64}$/, { message: "Not a valid message id." })
  clientMessageId: string;
}
