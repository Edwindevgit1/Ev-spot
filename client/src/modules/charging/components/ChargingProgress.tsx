import { Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { istTime } from "../../../utils/dates";
import { type ChargingRecord, getChargingRecord, type SessionKind } from "../services/charging.service";

const POLL_MS = 5_000;

/** Whether anything about the record can still change. Before there is one, the charger may not have started yet. */
const settled = (r: ChargingRecord | null) => !!r && r.status === "stopped" && r.billing.state !== "pending";
const booked = (r: ChargingRecord) => r.billing.state === "recorded" || r.billing.state === "already_finished";

/**
 * Live progress from the charger of one booking or walk-in. Shows nothing when no charger reports it, which is the case
 * until one is connected: the station then enters the energy by hand, as before.
 * `onRecorded` is called when the reading reaches the bill while this is on screen, so the page can reload the session.
 */
export function ChargingProgress({
  kind,
  sessionId,
  audience,
  onRecorded,
  onLevel,
}: {
  kind: SessionKind;
  sessionId: string;
  audience: "driver" | "owner";
  onRecorded?: () => void;
  /** Called with the battery level the charger reports, for a page that draws it. */
  onLevel?: (percent: number) => void;
}) {
  const [record, setRecord] = useState<ChargingRecord | null>(null);
  const callback = useRef(onRecorded);
  useEffect(() => {
    callback.current = onRecorded;
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let waiting = false;
    const load = async () => {
      let next: ChargingRecord | null | undefined;
      try {
        next = await getChargingRecord(kind, sessionId);
      } catch {
        // Keep what is shown, and ask again.
      }
      if (cancelled) return;
      if (next !== undefined) {
        setRecord(next);
        if (next && booked(next) && waiting) callback.current?.();
        waiting = !!next && !settled(next);
        if (settled(next)) return;
      }
      timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [kind, sessionId]);

  const socPercent = record?.socPercent;
  const levelCallback = useRef(onLevel);
  useEffect(() => {
    levelCallback.current = onLevel;
  });
  useEffect(() => {
    if (socPercent !== undefined) levelCallback.current?.(socPercent);
  }, [socPercent]);

  if (!record) return null;

  const live = record.status === "charging";
  const share = record.expectedKwh ? Math.min(100, Math.round((record.consumedKwh / record.expectedKwh) * 100)) : undefined;
  const details = [
    live && record.powerKw !== undefined ? `${record.powerKw} kW` : null,
    record.socPercent !== undefined ? `Battery ${Math.round(record.socPercent)}%` : null,
    `${live ? "Last reading" : "Stopped"} ${istTime(record.stoppedAt ?? record.lastReadingAt)}`,
  ].filter(Boolean);

  return (
    <section aria-label="Charger progress" className="grid gap-2 rounded-lg border border-line p-3">
      <p className="flex items-center gap-2 text-sm text-ink-secondary">
        <Zap className="size-4" aria-hidden /> {live ? "Live from the charger" : "Measured by the charger"}
      </p>
      <p className="text-lg font-semibold text-ink">
        {record.consumedKwh} kWh
        {record.expectedKwh !== undefined && <span className="text-sm font-normal text-ink-muted"> of about {record.expectedKwh} kWh</span>}
      </p>
      {share !== undefined && (
        <div role="progressbar" aria-label="Energy delivered" aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-ink" style={{ width: `${share}%` }} />
        </div>
      )}
      <p className="text-xs text-ink-muted">{details.join(" · ")}</p>
      {record.billing.state === "pending" && <p className="text-sm text-ink-secondary">Sending this reading to the bill…</p>}
      {record.billing.state === "refused" && (
        <p className="text-sm text-ink-secondary">
          {audience === "owner"
            ? `This reading could not be used for the bill${record.billing.reason ? `: ${record.billing.reason}` : "."} Enter the energy yourself.`
            : "The station will confirm the energy delivered."}
        </p>
      )}
      {record.billing.state === "already_finished" && record.billing.bookedKwh !== undefined && record.billing.bookedKwh !== record.consumedKwh && (
        <p className="text-sm text-ink-secondary">The bill uses {record.billing.bookedKwh} kWh, entered by the station.</p>
      )}
    </section>
  );
}
