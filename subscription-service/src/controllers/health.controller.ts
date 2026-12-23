import type { NextResponse } from "next/server";
import type ConnectDB from "../config/db";
import { StatusCode } from "../constants/statusCode";
import { ResponseHelper } from "../utils/ResponseHelper";

export class HealthController {
  constructor(private _db: ConnectDB) {}

  /** Liveness: the process answers. A slow database must not get a healthy process restarted. */
  health = async (): Promise<NextResponse> => ResponseHelper.success(StatusCode.OK, "EV Spot subscription service is live", { service: "ev-spot-subscription-service", status: "ok" });

  /** Readiness: it can also do its work. */
  ready = async (): Promise<NextResponse> => {
    const up = await this._db.ping();
    const data = { ready: up, checks: { database: { status: up ? "up" : "down" } } };
    return ResponseHelper.success(up ? StatusCode.OK : StatusCode.SERVICE_UNAVAILABLE, up ? "Ready" : "Not ready", data);
  };
}
