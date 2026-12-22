import type { IStationRepository } from "@/interfaces/repository/IStationRepository";
import type { IServerClient } from "@/interfaces/service/clients/IServerClient";
import { toStationCopyDTO } from "@/mappers/station.mapper";
import type { IStation } from "@/models/station/station.model";
import { Logger } from "@/utils/logger";

const BATCH = 100;

/**
 * Keeps the server's copy of every station up to date: the transactional outbox, kept on the station itself. A change is
 * sent right after it is saved, so in the normal case the server has it before the owner's or admin's request is answered;
 * anything the server did not take is sent again on a timer until it is. The server ignores a version older than the one
 * it has, so a repeat or a late delivery changes nothing.
 */
export class StationSync {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private _stations: IStationRepository,
    private _server: IServerClient,
  ) {}

  /** Sends this version of the station now. Never throws: on failure the timer sends it again. */
  async deliver(station: IStation): Promise<void> {
    try {
      const id = station._id.toString();
      const version = station.syncVersion;
      if (station.deletedAt) {
        if (await this._server.syncStation({ deletedId: id, version })) await this._stations.purge(id);
      } else if (await this._server.syncStation({ station: toStationCopyDTO(station), version })) {
        await this._stations.markSynced(id, version);
      }
    } catch (e) {
      Logger.error("Could not record a station change as delivered", e);
    }
  }

  /** One pass over everything the server has not taken yet. Returns how many were sent. */
  async sweep(): Promise<number> {
    if (this._running) return 0;
    this._running = true;
    try {
      const pending = await this._stations.findUnsynced(BATCH);
      for (const station of pending) await this.deliver(station);
      return pending.length;
    } catch (e) {
      Logger.error("Station sync pass failed", e);
      return 0;
    } finally {
      this._running = false;
    }
  }

  start(intervalMs: number): void {
    if (this._timer || intervalMs <= 0) return;
    this._timer = setInterval(() => void this.sweep(), intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}
