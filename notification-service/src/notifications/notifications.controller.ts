import { Controller, Get, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { NOTIFICATION_MESSAGES } from "../constants/messages";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { NotificationListDto } from "./dto/notification.dto";
import { toNotificationDto } from "./notification.mapper";
import { NotificationsService } from "./notifications.service";

@ApiCookieAuth()
@ApiTags("Notifications")
@UseGuards(AuthGuard)
@Controller("user/notifications")
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  /** The signed-in person's newest notices and how many are unread. */
  @ApiResult(HttpStatus.OK, NotificationListDto)
  @Get()
  async list(@CurrentUser() user: JwtPayload) {
    const { notifications, unreadCount } = await this.notificationsService.list(user.userId);
    return success(NOTIFICATION_MESSAGES.FETCHED, { notifications: notifications.map(toNotificationDto), unreadCount });
  }

  @ApiResult(HttpStatus.OK)
  @Patch("read-all")
  async markAllRead(@CurrentUser() user: JwtPayload) {
    await this.notificationsService.markAllRead(user.userId);
    return success(NOTIFICATION_MESSAGES.ALL_READ);
  }

  @ApiParam({ name: "id", type: String })
  @ApiResult(HttpStatus.OK)
  @Patch(":id/read")
  async markRead(@CurrentUser() user: JwtPayload, @Param("id") id: string) {
    await this.notificationsService.markRead(user.userId, id);
    return success(NOTIFICATION_MESSAGES.READ);
  }
}
