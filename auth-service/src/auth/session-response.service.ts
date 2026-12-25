import { Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { toAccountDto } from "../accounts/account.mapper";
import { type ApiResponseBody, success } from "../utils/api-response";
import { AuthCookiesService } from "./auth-cookies.service";
import type { RequestMeta, SignedIn } from "./auth.service";
import type { SignedInDto } from "./dto/responses.dto";
import { ADMIN_SESSION_KEY } from "./session-cookies";

/** What is kept about the device that signs in. */
export const metaOf = (request: Request): RequestMeta => ({ userAgent: request.headers["user-agent"] });

/** Answers a sign-in. The tokens go into httpOnly cookies. The JSON body carries only the account. */
@Injectable()
export class SessionResponseService {
  constructor(private readonly authCookiesService: AuthCookiesService) {}

  signedIn(response: Response, message: string, { user, accessToken, refreshToken }: SignedIn): ApiResponseBody<SignedInDto> {
    this.authCookiesService.set(response, user.role === "admin" ? ADMIN_SESSION_KEY : user.id, accessToken, refreshToken);
    return success<SignedInDto>(message, { user: toAccountDto(user) });
  }
}
