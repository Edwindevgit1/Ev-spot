import { lazy, Suspense, useEffect, useId, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { PROVIDER_LABEL } from "../../station/constants/labels";
import type { PendingChange } from "../../station/services/station.service";
import { decideStationChange, type StationForReview } from "../services/admin.service";

/** The map is loaded only when a change moves the station. */
const StationLocationMap = lazy(() => import("../../station/components/StationLocationMap"));

type Field = Exclude<keyof PendingChange, "submittedAt">;

const FIELDS: { key: Field; label: string }[] = [
  { key: "name", label: "Station name" },
  { key: "address", label: "Address" },
  { key: "latitude", label: "Latitude" },
  { key: "longitude", label: "Longitude" },
  { key: "connectors", label: "Connectors" },
  { key: "providerType", label: "Provider type" },
];

const show = (key: Field, value: PendingChange[Field]) => {
  if (key === "connectors") return (value as NonNullable<PendingChange["connectors"]>).map((c) => `${c.type}${c.powerKw !== undefined ? ` · ${c.powerKw} kW` : ""}`).join(", ");
  if (key === "providerType") return PROVIDER_LABEL[value as NonNullable<PendingChange["providerType"]>];
  return String(value);
};

interface Props {
  /** The station whose requested changes are shown. Nothing is rendered without one that has them. */
  station: StationForReview | null;
  onDecided: (station: StationForReview) => void;
  onClose: () => void;
}

/** What an owner wants to change, next to what drivers see now, with the admin's decision. */
export function StationChangeDialog({ station, onDecided, onClose }: Props) {
  const titleId = useId();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const change = station?.pendingChange;
  const open = !!change;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!station || !change) return null;

  const moved = change.latitude !== undefined || change.longitude !== undefined;
  // A move is read as a pair, so the coordinate that stayed the same is listed too.
  const listed = FIELDS.filter(({ key }) => change[key] !== undefined || (moved && (key === "latitude" || key === "longitude")));

  const decide = async (decision: "approved" | "rejected") => {
    setBusy(true);
    try {
      const updated = await decideStationChange(station.id, decision, change.submittedAt, decision === "rejected" ? note.trim() : undefined);
      notify.success(decision === "approved" ? "Changes approved." : "Changes rejected. The old details stay.");
      setRejecting(false);
      setNote("");
      onDecided(updated);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={() => !busy && onClose()} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative max-h-full w-full max-w-2xl overflow-y-auto rounded-3xl border border-line bg-surface p-6 text-ink shadow-[var(--shadow-elevated)]"
      >
        <h2 id={titleId} className="text-xl">
          Requested changes
        </h2>
        <p className="mt-2 text-sm text-ink-secondary">
          {station.owner.name} wants to change {station.name}. Drivers see the current details until you approve.
        </p>
        <table className="mt-4 w-full table-fixed text-left text-sm">
          <thead className="text-ink-muted">
            <tr>
              <th scope="col" className="w-1/4 py-2 pr-3 font-semibold">
                Detail
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Current
              </th>
              <th scope="col" className="py-2 font-semibold">
                Requested
              </th>
            </tr>
          </thead>
          <tbody>
            {listed.map(({ key, label }) => (
              <tr key={key} className="border-t border-line align-top">
                <th scope="row" className="py-2 pr-3 font-semibold">
                  {label}
                </th>
                <td className="break-words py-2 pr-3 text-ink-secondary">{show(key, station[key])}</td>
                <td className="break-words py-2 font-semibold">{change[key] === undefined ? <span className="font-normal text-ink-muted">Unchanged</span> : show(key, change[key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {moved && (
          <div className="mt-4 grid gap-2">
            <Suspense fallback={<div className="grid h-72 place-items-center rounded-2xl border border-line text-sm text-ink-secondary">Loading map…</div>}>
              <StationLocationMap
                key={change.submittedAt}
                position={[station.latitude, station.longitude]}
                requested={[change.latitude ?? station.latitude, change.longitude ?? station.longitude]}
                label={`Current and requested location of ${station.name}`}
              />
            </Suspense>
            <p className="text-xs text-ink-secondary">Grey pin: current location. Green pin: requested location.</p>
          </div>
        )}
        {rejecting && (
          <Textarea
            autoFocus
            className="mt-4"
            aria-label="Why the changes are rejected. The owner will see this note."
            placeholder="Why are these changes rejected? The owner will see this."
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button variant="outline" disabled={busy || (rejecting && !note.trim())} onClick={() => (rejecting ? decide("rejected") : setRejecting(true))}>
            {rejecting ? "Confirm rejection" : "Reject changes"}
          </Button>
          <Button onClick={() => decide("approved")} isLoading={busy} disabled={busy}>
            Approve changes
          </Button>
        </div>
      </div>
    </div>
  );
}
