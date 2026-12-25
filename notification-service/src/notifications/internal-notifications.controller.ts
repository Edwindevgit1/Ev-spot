import { Body, Controller, HttpStatus, Post, Res, UseGuards } from "@nestjs/common";
import { ApiSecurity, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { NOTIFICATION_MESSAGES } from "../constants/messages";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { CreateNotificationDto } from "./dto/create-notification.dto";
import { StoredNotificationDto } from "./dto/notification.dto";
import { NotificationsService } from "./notifications.service";

/** For the other EV Spot services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/notifications")
export class InternalNotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  /**
   * Each service's notification outbox delivers here. Stored once per key, however often it is sent: 201 for a new notice,
   * 200 for a repeat. Either way the sender may stop sending it.
   */
  @ApiResult(HttpStatus.CREATED, StoredNotificationDto)
  @Post()
  async store(@Body() notice: CreateNotificationDto, @Res({ passthrough: true }) response: Response) {
    const created = await this.notificationsService.store(notice);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return success(NOTIFICATION_MESSAGES.STORED, { created });
  }
}
