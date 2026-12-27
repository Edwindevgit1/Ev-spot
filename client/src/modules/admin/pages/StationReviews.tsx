import { ChevronRight, EyeOff, MapPin, Search, Zap } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { Input, Textarea } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { blockStation, getStationsForReview, reviewStation, unblockStation, type StationForReview } from "../services/admin.service";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { PROVIDER_LABEL } from "../../station/constants/labels";
import { StationChangeDialog } from "../components/StationChangeDialog";
import { ReviewStatusBadge } from "../../station/components/ReviewStatusBadge";
import type { ReviewStatus } from "../../station/services/station.service";
import { parseApiError } from "../../../utils/apiError";

type Decision = "approved" | "rejected" | "needs_correction";
type Filter = ReviewStatus | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "pending", label: "Awaiting review" },
  { value: "needs_correction", label: "Needs correction" },
  { value: "rejected", label: "Rejected" },
  { value: "approved", label: "Approved" },
  { value: "all", label: "All" },
];

const NOTE_COPY: Record<Exclude<Decision, "approved">, { button: string; prompt: string }> = {
  needs_correction: { button: "Ask for correction", prompt: "What does the owner need to fix? They will see this note." },
  rejected: { button: "Reject", prompt: "Why is this station rejected? The owner will see this note." },
};

/** Station profiles waiting for review. Approve them, or ask for a correction or reject them with a note. */
export default function StationReviews() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [stations, setStations] = useState<StationForReview[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The station and decision whose note is being written. */
  const [noting, setNoting] = useState<{ id: string; decision: Exclude<Decision, "approved"> } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  /** The station whose visibility is about to change, and the action to confirm. */
  const [confirmBlock, setConfirmBlock] = useState<{ station: StationForReview; action: "block" | "unblock" } | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const [query, setQuery] = useState("");
  /** The station whose requested changes are open. */
  const [reviewing, setReviewing] = useState<StationForReview | null>(null);

  const term = query.trim().toLowerCase();
  // A search looks through every status, so a match is found even on another tab.
  const searching = term.length > 0;
  const listFilter: Filter = searching ? "all" : filter;

  useEffect(() => {
    let cancelled = false;
    setStations(null);
    setLoadError(null);
    getStationsForReview(listFilter === "all" ? undefined : listFilter)
      .then((s) => !cancelled && setStations(s))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
    // Only switching between "searching" and browsing reloads; typing narrows the list already loaded.
  }, [listFilter]);

  const shown = term ? (stations?.filter((s) => [s.code, s.name, s.address, s.owner.name, s.owner.email].some((field) => field?.toLowerCase().includes(term))) ?? null) : stations;

  const decide = async (id: string, decision: Decision, noteText?: string) => {
    setBusy(id);
    try {
      const updated = await reviewStation(id, decision, noteText);
      // Keep the station in view only while it still matches the filter.
      setStations((list) => list?.map((s) => (s.id === updated.id ? updated : s)).filter(matchesFilter) ?? null);
      notify.success(decision === "approved" ? "Station approved." : "Owner notified.");
      setNoting(null);
      setNote("");
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(null);
    }
  };

  /** Whether a station still belongs in the list on screen. A requested change counts as awaiting review. */
  const matchesFilter = (s: StationForReview) => listFilter === "all" || s.reviewStatus === listFilter || (listFilter === "pending" && !!s.pendingChange);

  const toggleBlock = async () => {
    if (!confirmBlock) return;
    const { station, action } = confirmBlock;
    const reason = blockReason.trim();
    if (action === "block" && reason.length < 3) {
      notify.error("Add a reason for blocking (at least 3 characters). The owner will see it.");
      return;
    }
    setBusy(station.id);
    try {
      const updated = action === "block" ? await blockStation(station.id, reason) : await unblockStation(station.id);
      setStations((list) => list?.map((s) => (s.id === updated.id ? updated : s)) ?? null);
      notify.success(action === "block" ? "Station blocked." : "Station unblocked.");
      setConfirmBlock(null);
      setBlockReason("");
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(null);
    }
  };

  const submitNote = () => {
    if (!noting) return;
    const text = note.trim();
    if (!text) {
      notify.error("Add a note explaining the decision.");
      return;
    }
    decide(noting.id, noting.decision, text);
  };

  return (
    <div className="grid gap-8">
      <PageHeading eyebrow="Admin" title="Station reviews" description="Each station profile is reviewed before drivers can see it. Owners are told the decision by notification." />

      <Input
        type="search"
        aria-label="Search stations by code, name, address or owner"
        placeholder="Search by code, name, address or owner"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        leftIcon={<Search className="size-4" aria-hidden />}
      />
      <div role="tablist" aria-label="Filter by review status" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
              filter === f.value ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      <StationChangeDialog
        station={reviewing}
        onClose={() => setReviewing(null)}
        onDecided={(updated) => {
          setStations((list) => list?.map((s) => (s.id === updated.id ? updated : s)).filter(matchesFilter) ?? null);
          setReviewing(null);
        }}
      />

      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {stations && stations.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">Nothing here right now.</p>
        </Card>
      )}
      {stations && stations.length > 0 && shown && shown.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No stations match “{query.trim()}”.</p>
        </Card>
      )}

      <ul className="grid gap-4">
        {shown?.map((s) => (
          <li key={s.id}>
            <Card className="grid gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 grid gap-1">
                  <Link to={APP_ROUTES.ADMIN.STATION_DETAIL.replace(":id", s.id)} className="inline-flex max-w-full items-center gap-1 font-semibold hover:underline">
                    <span className="truncate">{s.name}</span>
                    <ChevronRight className="size-4 shrink-0" aria-hidden />
                  </Link>
                  {s.code && <p className="font-mono text-xs text-ink-secondary">{s.code}</p>}
                  <p className="flex items-center gap-2 break-words text-sm text-ink-secondary">
                    <MapPin className="size-4 shrink-0" aria-hidden />
                    {s.address}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)} · {PROVIDER_LABEL[s.providerType]} · {s.owner.name} ({s.owner.email})
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {s.blocked && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
                      <EyeOff className="size-3" aria-hidden />
                      Blocked
                    </span>
                  )}
                  {s.pendingChange && <span className="inline-flex items-center rounded-full border border-line bg-accent-tint px-3 py-1 text-xs font-semibold">Changes requested</span>}
                  <ReviewStatusBadge status={s.reviewStatus} />
                </div>
              </div>

              <ul className="flex flex-wrap gap-2">
                {s.connectors.map((c, i) => (
                  <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-secondary">
                    <Zap className="size-3" aria-hidden />
                    {c.type}
                    {c.powerKw !== undefined && ` · ${c.powerKw} kW`}
                  </li>
                ))}
              </ul>

              {s.blocked && s.blockReason && (
                <p className="rounded-xl border border-line p-3 text-sm text-ink-secondary">
                  <span className="font-semibold text-ink">Block reason: </span>
                  {s.blockReason}
                </p>
              )}

              {s.reviewNote && (
                <p className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
                  <span className="font-semibold text-ink">Last note: </span>
                  {s.reviewNote}
                </p>
              )}

              {noting?.id === s.id ? (
                <div className="grid gap-3">
                  <label htmlFor={`note-${s.id}`} className="text-sm font-semibold">
                    {NOTE_COPY[noting.decision].prompt}
                  </label>
                  <Textarea id={`note-${s.id}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex justify-end gap-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setNoting(null);
                        setNote("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button size="sm" isLoading={busy === s.id} disabled={busy !== null} onClick={submitNote}>
                      {NOTE_COPY[noting.decision].button}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap justify-end gap-3">
                  {/* A station still on its first review is not live for drivers, so there is nothing to block yet. */}
                  {(s.blocked || s.reviewHistory.some((h) => h.decision === "approved")) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setBlockReason("");
                        setConfirmBlock({ station: s, action: s.blocked ? "unblock" : "block" });
                      }}
                    >
                      {s.blocked ? "Unblock" : "Block"}
                    </Button>
                  )}
                  {s.pendingChange && (
                    <Button size="sm" disabled={busy !== null} onClick={() => setReviewing(s)}>
                      Review changes
                    </Button>
                  )}
                  {!s.pendingChange && s.reviewStatus !== "needs_correction" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setNoting({ id: s.id, decision: "needs_correction" });
                        setNote("");
                      }}
                    >
                      Ask for correction
                    </Button>
                  )}
                  {!s.pendingChange && s.reviewStatus !== "rejected" && s.reviewStatus !== "approved" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setNoting({ id: s.id, decision: "rejected" });
                        setNote("");
                      }}
                    >
                      Reject
                    </Button>
                  )}
                  {!s.pendingChange && s.reviewStatus !== "approved" && s.reviewStatus !== "rejected" && (
                    <Button size="sm" isLoading={busy === s.id} disabled={busy !== null} onClick={() => decide(s.id, "approved")}>
                      Approve
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={confirmBlock !== null}
        title={confirmBlock?.action === "block" ? "Block this station?" : "Unblock this station?"}
        description={
          confirmBlock?.action === "block"
            ? `${confirmBlock.station.name} will be hidden from drivers until you unblock it. The owner will be told by notification.`
            : `${confirmBlock?.station.name ?? "This station"} can be seen by drivers again once it is approved. The owner will be told by notification.`
        }
        confirmLabel={confirmBlock?.action === "block" ? "Block" : "Unblock"}
        cancelLabel="Cancel"
        busy={busy !== null}
        confirmDisabled={confirmBlock?.action === "block" && blockReason.trim().length < 3}
        onConfirm={toggleBlock}
        onCancel={() => {
          setConfirmBlock(null);
          setBlockReason("");
        }}
      >
        {confirmBlock?.action === "block" && (
          <>
            <label htmlFor="block-reason" className="text-sm font-semibold">
              Why is this station blocked? The owner will see this reason.
            </label>
            <Textarea id="block-reason" value={blockReason} maxLength={500} onChange={(e) => setBlockReason(e.target.value)} />
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
