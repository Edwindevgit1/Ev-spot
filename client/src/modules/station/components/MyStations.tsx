import { useEffect, useState } from "react";
import { Pencil, Plus, Zap } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/ui/status-badge";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { parseApiError } from "../../../utils/apiError";
import { listMyStations, type OwnerStation } from "../services/station.service";
import { PROVIDER_LABEL } from "../labels";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { StationForm } from "./StationForm";

/** The owner's own stations, with a form to add one and to edit each. Only approved owners can add or edit. */
export function MyStations() {
  const user = useAppSelector((s) => s.auth.user);
  const approved = user?.ownerStatus === "approved";
  const [stations, setStations] = useState<OwnerStation[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** Only one station is open for editing at a time. */
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listMyStations()
      .then((s) => !cancelled && setStations(s))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="grid gap-5">
      {!approved && (
        <p role="status" className="rounded-2xl border border-line bg-accent-tint p-4 text-sm text-ink-secondary">
          You can add stations once an admin has approved your owner account.
        </p>
      )}

      {!adding && editingId === null && (
        <div>
          <Button leftIcon={<Plus className="size-4" />} disabled={!approved} onClick={() => setAdding(true)}>
            Add station
          </Button>
        </div>
      )}

      {adding && (
        <Card className="grid gap-4">
          <p className="text-lg font-semibold">New charging station</p>
          <StationForm
            onCancel={() => setAdding(false)}
            onSaved={(station) => {
              setStations((list) => [station, ...(list ?? [])]);
              setAdding(false);
            }}
          />
        </Card>
      )}

      {loadError && <p role="alert" className="text-sm text-ink-secondary">{loadError}</p>}
      {stations && stations.length === 0 && !adding && (
        <Card>
          <p className="text-sm text-ink-secondary">No stations yet.{approved ? " Add your first charging station." : ""}</p>
        </Card>
      )}

      <ul className="grid gap-3">
        {stations?.map((s) =>
          s.id === editingId ? (
            <li key={s.id}>
              <Card className="grid gap-4">
                <p className="text-lg font-semibold">Edit station</p>
                <p className="text-sm text-ink-secondary">Changing the name, address, location, connectors or provider type sends this station back for review. Changing only its status does not.</p>
                <StationForm
                  station={s}
                  onCancel={() => setEditingId(null)}
                  onSaved={(updated) => {
                    setStations((list) => list?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
                    setEditingId(null);
                  }}
                />
              </Card>
            </li>
          ) : (
            <li key={s.id}>
              <Card className="grid gap-3 !p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{s.name}</p>
                    <p className="break-words text-sm text-ink-secondary">{s.address}</p>
                  </div>
                  <StatusBadge status={s.status} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                  <ReviewStatusBadge status={s.reviewStatus} />
                  <span>{PROVIDER_LABEL[s.providerType]}</span>
                </div>
                {s.reviewNote && (s.reviewStatus === "needs_correction" || s.reviewStatus === "rejected") && (
                  <p className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                    <span className="font-semibold text-ink">Admin note: </span>
                    {s.reviewNote}
                  </p>
                )}
                <ul className="flex flex-wrap gap-2">
                  {s.connectors.map((c, i) => (
                    <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-secondary">
                      <Zap className="size-3" aria-hidden />
                      {c.type}
                      {c.powerKw !== undefined && ` · ${c.powerKw} kW`}
                    </li>
                  ))}
                </ul>
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Pencil className="size-4" />}
                    disabled={!approved || adding || editingId !== null}
                    onClick={() => setEditingId(s.id)}
                  >
                    Edit
                  </Button>
                </div>
              </Card>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
