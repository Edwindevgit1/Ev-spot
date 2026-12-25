import { ApiProperty } from "@nestjs/swagger";

export class NotificationDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty()
  read: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class NotificationListDto {
  @ApiProperty({ type: [NotificationDto] })
  notifications: NotificationDto[];

  @ApiProperty()
  unreadCount: number;
}

export class StoredNotificationDto {
  @ApiProperty({ description: "False for a repeat of a notice that was already stored" })
  created: boolean;
}
