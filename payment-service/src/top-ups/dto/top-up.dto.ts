import { ApiProperty } from "@nestjs/swagger";

/** What a request answers with. */

export class TopUpOptionsDto {
  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ description: "Test mode: Razorpay's test cards, no real money" })
  testMode: boolean;
}

export class TopUpOrderDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  orderId: string;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty()
  currency: string;

  @ApiProperty({ description: "Razorpay's public key id, which its payment window needs" })
  keyId: string;
}

export class TopUpResultDto {
  @ApiProperty({ description: "False: the payment is real, and the money follows when Razorpay says it has it" })
  credited: boolean;
}
