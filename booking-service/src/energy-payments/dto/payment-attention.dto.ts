import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Why an admin cannot write a session off now. `prepaid_needs_review`: a booking with energy paid up front, which a write-off cannot settle. */
export type WriteOffBlockedReason = "payment_in_progress" | "prepaid_needs_review";

export class AttentionPaymentDto {
  @ApiProperty({ enum: ["unpaid", "processing"], description: "unpaid: waiting for the driver. processing: a payment attempt holds the session." })
  status: "unpaid" | "processing";

  @ApiProperty({ type: "integer" })
  amountDuePaise: number;

  @ApiProperty({ type: "integer" })
  revision: number;

  @ApiProperty({ type: "integer" })
  corrections: number;
}

export class AttentionItemDto {
  @ApiProperty({ enum: ["booking", "walk_in"] })
  kind: "booking" | "walk_in";

  @ApiProperty()
  id: string;

  @ApiPropertyOptional({ description: "A booking's reference" })
  reference?: string;

  @ApiProperty()
  driverName: string;

  @ApiProperty()
  stationName: string;

  @ApiProperty({ type: AttentionPaymentDto })
  payment: AttentionPaymentDto;

  @ApiProperty({ format: "date-time", description: "When the energy was finished and the driver was asked to pay" })
  awaitingSince: string;

  @ApiPropertyOptional({ format: "date-time", description: "When the current payment attempt started (processing only)" })
  processingSince?: string;

  @ApiProperty()
  canWriteOff: boolean;

  @ApiPropertyOptional({ enum: ["payment_in_progress", "prepaid_needs_review"] })
  writeOffBlockedReason?: WriteOffBlockedReason;
}

export class AttentionListDto {
  @ApiProperty({ type: [AttentionItemDto] })
  items: AttentionItemDto[];

  @ApiProperty({ description: "True when more sessions are waiting than were listed" })
  truncated: boolean;
}
