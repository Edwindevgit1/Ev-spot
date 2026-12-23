import { NextResponse } from "next/server";
import type { IApiResponse } from "../interfaces/common/IApiResponse";

export class ResponseHelper {
  static success<T>(statusCode: number, message: string, data?: T): NextResponse {
    const body: IApiResponse<T> = { success: true, message, ...(data !== undefined ? { data } : {}) };
    return NextResponse.json(body, { status: statusCode });
  }

  static error(statusCode: number, message: string, code?: string, errors?: Record<string, string>): NextResponse {
    const body: IApiResponse = { success: false, message, ...(code ? { code } : {}), ...(errors ? { errors } : {}) };
    return NextResponse.json(body, { status: statusCode });
  }
}
