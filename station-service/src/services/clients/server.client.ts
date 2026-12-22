import { SERVER_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import type { IStationSyncRequestDTO } from "@/dtos/station.dto";
import type { IServerClient } from "@/interfaces/service/clients/IServerClient";
import { Logger } from "@/utils/logger";

const TIMEOUT_MS = 3_000;

/** Calls the EV Spot server directly. An event on the message broker takes its place when there is one. */
export class ServerClient implements IServerClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async syncStation(change: IStationSyncRequestDTO): Promise<boolean> {
    const stationId = "station" in change ? change.station.id : change.deletedId;
    try {
      const res = await fetch(this._baseUrl + SERVER_ROUTES.STATION_SYNC, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify(change),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) Logger.warn("The server did not take a station change; it is sent again later", { stationId, version: change.version, status: res.status });
      return res.ok;
    } catch (e) {
      Logger.warn("Could not reach the server with a station change; it is sent again later", { stationId, version: change.version, reason: (e as Error).name });
      return false;
    }
  }
}
