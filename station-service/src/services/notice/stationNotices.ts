import type { IStationRepository } from "@/interfaces/repository/IStationRepository";
import { STATION_NOTICES } from "@/constants/messages";
import type { IStation } from "@/models/station/station.model";
import type { INotificationClient, INotice } from "@/services/clients/notification.client";
import { Logger } from "@/utils/logger";

const BATCH = 100;

/** What the owner has not been told about this station yet. */
export function stationNoticesFor(station: IStation): INotice[] {
  const m = STATION_NOTICES;
  const before = station.noticed;
  const id = station._id.toString();
  const userId = station.ownerId.toString();
  const notices: INotice[] = [];
  // A new decision has a new review time, also when it is the same decision again. An owner's edit sets it back to
  // pending and keeps the time, so it tells nobody.
  const at = station.reviewedAt?.getTime();
  if (at !== undefined && at !== before?.reviewedAt?.getTime()) {
    const words =
      station.reviewStatus === "approved"
        ? [m.REVIEW_APPROVED_TITLE, m.REVIEW_APPROVED_BODY]
        : station.reviewStatus === "rejected"
          ? [m.REVIEW_REJECTED_TITLE, m.REVIEW_REJECTED_BODY]
          : station.reviewStatus === "needs_correction"
            ? [m.REVIEW_CORRECTION_TITLE, m.REVIEW_CORRECTION_BODY]
            : null;
    if (words) notices.push({ key: `s:${id}:r:${at}`, userId, title: words[0]!, body: words[1]! });
  }
  if (!!before?.blocked !== !!station.blocked) {
    const [title, body] = station.blocked ? [m.BLOCKED_TITLE, `${m.BLOCKED_BODY} Reason: ${station.blockReason}`] : [m.UNBLOCKED_TITLE, m.UNBLOCKED_BODY];
    notices.push({ key: `s:${id}:b:${station.syncVersion}`, userId, title, body });
  }
  return notices;
}

/**
 * Tells owners about reviews and blocks: the transactional outbox, kept on the station itself. A notice is sent right after
 * the change is saved; one the notification service did not take is sent again on a timer until it is.
 */
export class StationNotices {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private _stations: IStationRepository,
    private _notifications: INotificationClient,
  ) {}

  /** Sends what this version of the station calls for. Never throws: on failure the timer sends it again. */
  async deliver(station: IStation): Promise<void> {
    try {
      for (const notice of stationNoticesFor(station)) if (!(await this._notifications.deliver(notice))) return;
      await this._stations.markNoticed(station);
    } catch (e) {
      Logger.error("Could not record a station notice as delivered", e);
    }
  }

  /** One pass over everything not told yet. Returns how many stations were looked at. */
  async sweep(): Promise<number> {
    if (this._running) return 0;
    this._running = true;
    try {
      const pending = await this._stations.findUnnoticed(BATCH);
      for (const station of pending) await this.deliver(station);
      return pending.length;
    } catch (e) {
      Logger.error("Station notice pass failed", e);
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
