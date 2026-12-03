import type { Response } from "express";

/** Every response from every service has this shape. */
export interface APIResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  /** Stable machine-readable error code, errors only. */
  code?: string;
  /** Field name to message, validation errors only. */
  errors?: Record<string, string>;
}

export class ResponseHelper {
  static success<T>(res: Response, statusCode: number, message: string, data?: T): Response {
    const body: APIResponse<T> = { success: true, message, ...(data !== undefined ? { data } : {}) };
    return res.status(statusCode).json(body);
  }

  static error(res: Response, statusCode: number, message: string, code?: string, errors?: Record<string, string>): Response {
    const body: APIResponse = { success: false, message, ...(code ? { code } : {}), ...(errors ? { errors } : {}) };
    return res.status(statusCode).json(body);
  }
}
