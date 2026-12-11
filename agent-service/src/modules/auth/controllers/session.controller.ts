import type { Request, Response } from "express";
import { AUTH_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";

export interface ISessionResponseDTO {
  driver: { id: string; role: "user"; name?: string };
}

export class SessionController {
  /** The driver this request was verified as. Lets the web app check, before opening the assistant, that it may use it. */
  get = (req: Request, res: Response): void => {
    const d = req.driver!;
    ResponseHelper.success<ISessionResponseDTO>(res, StatusCode.OK, AUTH_MESSAGES.SESSION_CHECKED, { driver: { id: d.userId, role: d.role, ...(d.name ? { name: d.name } : {}) } });
  };
}
