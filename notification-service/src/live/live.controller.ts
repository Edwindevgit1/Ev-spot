import { Controller, Get, Res, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiProduces, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { LiveHub } from "./live-hub.service";
import { openLiveStream } from "./live-stream";

@ApiCookieAuth()
@ApiTags("Notifications")
@UseGuards(AuthGuard)
@Controller("user/notifications/stream")
export class LiveController {
  constructor(private readonly liveHub: LiveHub) {}

  /**
   * The live stream (Server-Sent Events) for the signed-in person: an event each time a notice is stored for them. The web app
   * then reloads what it shows. The session is named in ?session=, because the browser's EventSource cannot set headers.
   */
  @ApiProduces("text/event-stream")
  @ApiQuery({ name: "session", required: false, type: String })
  @RateLimit({ name: "stream", limit: 120, windowMs: 60_000 })
  @Get()
  stream(@CurrentUser() user: JwtPayload, @Res() response: Response): void {
    openLiveStream(response, (listener, onEvict) => this.liveHub.subscribe(user.userId, listener, onEvict));
  }
}
