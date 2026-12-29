import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2, Zap } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/ui/status-badge";
import { RestrictedNotice } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/hooks/useOwnerAccess";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { parseApiError } from "../../../utils/apiError";
import { deleteMyStation, listMyStations, resubmitMyStation, type OwnerStation } from "../services/station.service";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { notify } from "../../../lib/notify";
import { PROVIDER_LABEL } from "../constants/labels";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { StationForm } from "./StationForm";

/** The owner's own stations, with a form to add one and to edit each. Only approved owners can add or edit, and adding also needs a live plan. */
export function MyStations() {
  const user = useAppSelector((s) => s.auth.user);
  const approved = user?.ownerStatus === "approved";
  const [stations, setStations] = useState<OwnerStation[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const access = useOwnerAccess();
  /** Set when an owner without a plan tries to add a station. */
  const [planNeeded, setPlanNeeded] = useState(false);
  /** Only one station is open for editing at a time. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<OwnerStation | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await deleteMyStation(deleting.id);
      setStations((list) => list?.filter((x) => x.id !== deleting.id) ?? null);
      if (editingId === deleting.id) setEditingId(null);
      notify.success("Station deleted.");
      setDeleting(null);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const resubmit = async (id: string) => {
    setResubmittingId(id);
    try {
      const updated = await resubmitMyStation(id);
      setStations((list) => list?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
      notify.success("Station sent for review again.");
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setResubmittingId(null);
    }
  };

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
          <Button leftIcon={<Plus className="size-4" />} disabled={!approved} onClick={() => (access && !access.showOnMap ? setPlanNeeded(true) : setAdding(true))}>
            Add station
          </Button>
        </div>
      )}

      {planNeeded && <RestrictedNotice message="Take a subscription plan first. You can add stations only with an active plan." />}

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

      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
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
                <p className="text-sm text-ink-secondary">
                  Changes to the name, address, location, connectors or provider type need an admin's approval. Until then an approved station keeps its current details. Status and price per kWh
                  change at once.
                </p>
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
                    {s.code && <p className="font-mono text-xs text-ink-secondary">{s.code}</p>}
                    <p className="break-words text-sm text-ink-secondary">{s.address}</p>
                  </div>
                  <StatusBadge status={s.status} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                  <ReviewStatusBadge status={s.reviewStatus} />
                  <span>{PROVIDER_LABEL[s.providerType]}</span>
                </div>
                {s.blocked && (
                  <p role="status" className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                    An admin has blocked this station. Drivers cannot see it until it is unblocked.
                    {s.blockReason && (
                      <span className="mt-1 block">
                        <span className="font-semibold text-ink">Reason: </span>
                        {s.blockReason}
                      </span>
                    )}
                  </p>
                )}
                {s.reviewNote && (s.reviewStatus === "needs_correction" || s.reviewStatus === "rejected") && (
                  <p className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                    <span className="font-semibold text-ink">Admin note: </span>
                    {s.reviewNote}
                  </p>
                )}
                {s.pendingChange && (
                  <p role="status" className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                    Your changes are waiting for an admin. Drivers see the details above until they are approved.
                  </p>
                )}
                {s.changeRejectionNote && !s.pendingChange && (
                  <p className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                    <span className="font-semibold text-ink">Your changes were rejected: </span>
                    {s.changeRejectionNote}
                  </p>
                )}
                {s.reviewStatus === "rejected" && <p className="text-sm text-ink-secondary">This application was rejected. It cannot be edited or sent again, so you can only delete it.</p>}
                <p className="text-sm text-ink-secondary">
                  Price: <span className="font-semibold text-ink">₹{s.tariffPaisePerKwh / 100} per kWh</span>
                </p>
                <ul className="flex flex-wrap gap-2">
                  {s.connectors.map((c, i) => (
                    <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-secondary">
                      <Zap className="size-3" aria-hidden />
                      {c.type}
                      {c.powerKw !== undefined && ` · ${c.powerKw} kW`}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  {s.reviewStatus !== "rejected" && (
                    <Button variant="outline" size="sm" leftIcon={<Pencil className="size-4" />} disabled={!approved || adding || editingId !== null} onClick={() => setEditingId(s.id)}>
                      Edit
                    </Button>
                  )}

                  <Button
                    variant="destructive"
                    size="sm"
                    leftIcon={<Trash2 className="size-4" />}
                    disabled={!approved || adding || editingId !== null || resubmittingId !== null || !!s.blocked}
                    onClick={() => setDeleting(s)}
                  >
                    Delete
                  </Button>
                  {s.reviewStatus === "needs_correction" && (
                    <Button size="sm" isLoading={resubmittingId === s.id} disabled={!approved || adding || editingId !== null || resubmittingId !== null} onClick={() => resubmit(s.id)}>
                      Send for review again
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          ),
        )}
      </ul>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this station?"
        description={`${deleting?.name ?? "This station"} will be removed from your stations and cannot be recovered. Its review history is removed with it.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        busy={deleteBusy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
