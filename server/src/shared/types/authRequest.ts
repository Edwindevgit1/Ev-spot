import type { Request } from "express";
import type { TokenPayload } from "../../modules/auth/interfaces/service/auth/ITokenService.js";

export interface AuthRequest extends Request {
  user?: TokenPayload;
}
