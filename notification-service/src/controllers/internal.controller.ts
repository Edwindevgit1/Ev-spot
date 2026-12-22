import type { NextResponse } from "next/server";
import { NOTIFICATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICreateNotificationRequestDTO, ISendEmailRequestDTO } from "@/dtos/notification.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IEmailService } from "@/interfaces/service/email/IEmailService";
import type { INotificationService } from "@/interfaces/service/notification/INotificationService";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** Calls from the other EV Spot services. Guarded by the internal service key, not by a session. */
export class InternalController {
  constructor(
    private _notifications: INotificationService,
    private _email: IEmailService,
  ) {}

  /** 201 for a new notice, 200 for a repeat: either way the sender may stop sending it. */
  store = async (req: IHttpRequest): Promise<NextResponse> => {
    const created = await this._notifications.store(req.body as ICreateNotificationRequestDTO);
    return ResponseHelper.success(created ? StatusCode.CREATED : StatusCode.OK, NOTIFICATION_MESSAGES.STORED, { created });
  };

  sendEmail = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._email.send(req.body as ISendEmailRequestDTO);
    return ResponseHelper.success(StatusCode.OK, NOTIFICATION_MESSAGES.EMAIL_SENT);
  };
}
