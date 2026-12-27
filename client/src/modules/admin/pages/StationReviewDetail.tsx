import { ArrowLeft, ClipboardList, Mail, MapPin, Phone, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { Textarea } from "../../../components/ui/form";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { blockStation, getOwnerStanding, getStationForReview, reviewStation, unblockStation, type OwnerStanding, type StationForReview } from "../services/admin.service";
import { MODEL_LABEL, formatDate as formatPlanDate } from "../../subscription/services/subscription.service";
import StationLocationMap from "../../station/components/StationLocationMap";
import { ReviewStatusBadge } from "../../station/components/ReviewStatusBadge";
import { PROVIDER_LABEL } from "../../station/constants/labels";
import { StatusBadge } from "../../../components/ui/status-badge";
import { StationChangeDialog } from "../components/StationChangeDialog";
import type { ReviewStatus } from "../../station/services/station.service";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { parseApiError } from "../../../utils/apiError";

type Decision = "approved" | "rejected" | "needs_correction";

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" };
const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, DATE_FORMAT) : "Not yet");
const TIMELINE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
const formatTimelineDate = (iso: string) => new Date(iso).toLocaleString(undefined, TIMELINE_FORMAT);

const DECISION_LABEL: Record<ReviewStatus, string> = {
  pending: "Awaiting review",
  approved: "Approved",
  needs_correction: "Correction requested",
  rejected: "Rejected",
};
const DECISION_DOT: Record<ReviewStatus, string> = {
  pending: "bg-[var(--status-busy)]",
  approved: "bg-[var(--status-available)]",
  needs_correction: "bg-[var(--status-busy)]",
  rejected: "bg-[var(--status-offline)]",
};

const NOTE_COPY: Record<Exclude<Decision, "approved">, { button: string; prompt: string }> = {
  needs_correction: { button: "Ask for correction", prompt: "What does the owner need to fix? They will see this note." },
  rejected: { button: "Reject", prompt: "Why is this station rejected? The owner will see this note." },
};

/** Everything the admin needs to decide on one station profile: details, owner, location and the decision. */
export default function StationReviewDetail() {
  const { id = "" } = useParams();
  const location = useLocation();
  const [station, setStation] = useState<StationForReview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noting, setNoting] = useState<Exclude<Decision, "approved"> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<Decision | "block" | "unblock" | null>(null);
  /** The block or unblock the admin is confirming. */
  const [blockDialog, setBlockDialog] = useState<"block" | "unblock" | null>(null);
  const [blockReason, setBlockReason] = useState("");

  const [showChanges, setShowChanges] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getStationForReview(id)
      .then((s) => {
        if (cancelled) return;
        setStation(s);
        // Requested changes are what the admin came for, so they open by themselves.
        setShowChanges(!!s.pendingChange);
      })
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const ownerId = station?.owner.id;
  const [standing, setStanding] = useState<OwnerStanding | null>(null);
  const [standingError, setStandingError] = useState<string | null>(null);
  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    getOwnerStanding(ownerId)
      .then((s) => !cancelled && setStanding(s))
      .catch((e) => !cancelled && setStandingError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [ownerId]);

  const decide = async (decision: Decision, noteText?: string) => {
    if (!station) return;
    setBusy(decision);
    try {
      const updated = await reviewStation(station.id, decision, noteText);
      setStation(updated);
      notify.success(decision === "approved" ? "Station approved." : "Owner notified.");
      setNoting(null);
      setNote("");
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(null);
    }
  };

  const toggleBlock = async () => {
    if (!station || !blockDialog) return;
    const action = blockDialog;
    const reason = blockReason.trim();
    if (action === "block" && reason.length < 3) {
      notify.error("Add a reason for blocking (at least 3 characters). The owner will see it.");
      return;
    }
    setBusy(action);
    try {
      const updated = action === "block" ? await blockStation(station.id, reason) : await unblockStation(station.id);
      setStation(updated);
      notify.success(action === "block" ? "Station blocked." : "Station unblocked.");
      setBlockDialog(null);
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
    decide(noting, text);
  };

  // The page that opened this station (the owner page, or the review list) is where Back returns.
  const from = (location.state as { from?: { path: string; label: string } } | null)?.from;
  const backLink = (
    <Link to={from?.path ?? APP_ROUTES.ADMIN.STATIONS} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to {from?.label ?? "station reviews"}
    </Link>
  );

  if (loadError) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      </div>
    );
  }
  if (!station) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="status" className="text-sm text-ink-secondary">
          Loading station…
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      {backLink}
      <div className="flex flex-wrap items-start justify-between gap-6">
        <PageHeading
          eyebrow={station.code ? `Station review · ${station.code}` : "Station review"}
          title={station.name}
          description={`Submitted ${formatDate(station.createdAt)} by ${station.owner.name}.`}
          className="min-w-0 flex-1"
        />
        <Card className="grid w-full content-start gap-4 lg:w-auto">
          <p className="text-lg font-semibold">Decision</p>
          <div className="flex flex-nowrap items-center gap-3">
            {station.pendingChange && (
              <Button size="sm" disabled={busy !== null} onClick={() => setShowChanges(true)}>
                Review changes
              </Button>
            )}
            {!station.pendingChange && station.reviewStatus !== "approved" && station.reviewStatus !== "rejected" && (
              <Button size="sm" isLoading={busy === "approved"} disabled={busy !== null} onClick={() => decide("approved")}>
                Approve
              </Button>
            )}
            {!station.pendingChange && station.reviewStatus !== "needs_correction" && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setNoting("needs_correction");
                  setNote("");
                }}
              >
                Ask for correction
              </Button>
            )}
            {!station.pendingChange && station.reviewStatus !== "rejected" && station.reviewStatus !== "approved" && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setNoting("rejected");
                  setNote("");
                }}
              >
                Reject
              </Button>
            )}
            {(station.blocked || station.reviewHistory.some((h) => h.decision === "approved")) && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setBlockReason("");
                  setBlockDialog(station.blocked ? "unblock" : "block");
                }}
              >
                {station.blocked ? "Unblock" : "Block"}
              </Button>
            )}
          </div>
        </Card>
      </div>

      <StationChangeDialog
        station={showChanges ? station : null}
        onClose={() => setShowChanges(false)}
        onDecided={(updated) => {
          setStation(updated);
          setShowChanges(false);
        }}
      />

      <ConfirmDialog
        open={blockDialog !== null}
        title={blockDialog === "block" ? "Block this station?" : "Unblock this station?"}
        description={
          blockDialog === "block"
            ? `${station.name} will be hidden from drivers and shown as suspended until you unblock it. The owner will be told the reason by notification.`
            : `${station.name} can be seen by drivers again once it is approved. The owner will be told by notification.`
        }
        confirmLabel={blockDialog === "block" ? "Block" : "Unblock"}
        cancelLabel="Cancel"
        busy={busy !== null}
        confirmDisabled={blockDialog === "block" && blockReason.trim().length < 3}
        onConfirm={toggleBlock}
        onCancel={() => {
          setBlockDialog(null);
          setBlockReason("");
        }}
      >
        {blockDialog === "block" && (
          <>
            <label htmlFor="detail-block-reason" className="text-sm font-semibold">
              Why is this station blocked? The owner will see this reason.
            </label>
            <Textarea id="detail-block-reason" value={blockReason} maxLength={500} onChange={(e) => setBlockReason(e.target.value)} />
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={noting !== null}
        title={noting ? NOTE_COPY[noting].button : ""}
        description={noting ? NOTE_COPY[noting].prompt : undefined}
        confirmLabel={noting ? NOTE_COPY[noting].button : "Save"}
        cancelLabel="Cancel"
        busy={busy !== null}
        confirmDisabled={note.trim().length === 0}
        onConfirm={submitNote}
        onCancel={() => {
          setNoting(null);
          setNote("");
        }}
      >
        <Textarea id="detail-note" aria-label="Note for the owner" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </ConfirmDialog>

      <div className="flex flex-wrap items-center gap-3">
        <ReviewStatusBadge status={station.reviewStatus} />
        {station.owner.blocked ? (
          <span className="inline-flex items-center rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">Temporarily unavailable</span>
        ) : (
          <StatusBadge status={station.status} />
        )}
        {station.blocked && <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">Blocked · hidden from drivers</span>}
      </div>
      {station.blocked && station.blockReason && (
        <p className="rounded-xl border border-line p-3 text-sm text-ink-secondary">
          <span className="font-semibold text-ink">Block reason: </span>
          {station.blockReason}
        </p>
      )}

      <div className="grid gap-6">
        <div className="grid gap-6">
          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Location</p>
            <StationLocationMap
              // The map reads its pins once, so it is made again when a requested move appears or is answered.
              key={station.pendingChange?.submittedAt ?? "current"}
              position={[station.latitude, station.longitude]}
              requested={
                station.pendingChange?.latitude !== undefined || station.pendingChange?.longitude !== undefined
                  ? [station.pendingChange.latitude ?? station.latitude, station.pendingChange.longitude ?? station.longitude]
                  : undefined
              }
              label={`Map of ${station.name}`}
            />
            {(station.pendingChange?.latitude !== undefined || station.pendingChange?.longitude !== undefined) && (
              <p className="text-xs text-ink-secondary">Grey pin: current location. Green pin: requested location.</p>
            )}
            <p className="flex items-start gap-2 break-words text-sm">
              <MapPin className="mt-0.5 size-4 shrink-0 text-ink-secondary" aria-hidden />
              {station.address}
            </p>
            <p className="text-xs text-ink-muted">
              Latitude {station.latitude.toFixed(6)} · Longitude {station.longitude.toFixed(6)}
            </p>
          </Card>

          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Chargers</p>
            <ul className="grid gap-2">
              {station.connectors.map((c, i) => (
                <li key={i} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2 text-sm">
                  <span className="inline-flex items-center gap-2">
                    <Zap className="size-4 text-ink-secondary" aria-hidden />
                    Connector {i + 1}: {c.type}
                  </span>
                  <span className="text-ink-secondary">{c.powerKw !== undefined ? `${c.powerKw} kW` : "Power not given"}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="grid gap-6">
          <Card className="grid gap-3">
            <p className="text-lg font-semibold">Owner</p>
            <p className="font-semibold">{station.owner.name}</p>
            <p className="text-sm text-ink-secondary">{PROVIDER_LABEL[station.providerType]}</p>
            <p className="flex items-center gap-2 break-all text-sm text-ink-secondary">
              <Mail className="size-4 shrink-0" aria-hidden />
              {station.owner.email}
            </p>
            {station.owner.phone ? (
              <p className="flex items-center gap-2 text-sm text-ink-secondary">
                <Phone className="size-4 shrink-0" aria-hidden />
                {station.owner.phone}
              </p>
            ) : (
              <p className="text-sm text-ink-muted">No phone number on the account.</p>
            )}

            <div className="grid gap-3 border-t border-line pt-4">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-ink-muted">How the owner stands</p>
              {standingError ? (
                <p role="alert" className="text-sm text-ink-secondary">
                  {standingError}
                </p>
              ) : !standing ? (
                <p role="status" className="text-sm text-ink-secondary">
                  Loading owner…
                </p>
              ) : (
                <dl className="grid gap-2 text-sm">
                  <StandingRow label="Approval" value={APPROVAL_LABEL[standing.ownerStatus ?? "none"]} />
                  <StandingRow label="Account" value={standing.blocked ? "Blocked" : "Active"} tone={standing.blocked ? "bad" : undefined} />
                  <StandingRow label="Plan" value={planSummary(standing)} />
                  <StandingRow label="Plan ends" value={planEnds(standing)} />
                  <StandingRow
                    label="Visible to drivers"
                    value={standing.access.showOnMap ? "Yes, stations are on the map" : "No, stations are hidden"}
                    tone={standing.access.showOnMap ? undefined : "bad"}
                  />
                </dl>
              )}
              <Link
                to={APP_ROUTES.ADMIN.OWNER_DETAIL.replace(":id", station.owner.id)}
                state={{ from: { path: location.pathname, label: "this station" } }}
                className="text-sm font-semibold underline"
              >
                View owner details
              </Link>
            </div>
          </Card>
        </div>
      </div>

      <Card className="grid gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-full bg-accent-tint text-primary" aria-hidden>
              <ClipboardList className="size-5" />
            </span>
            <p className="text-lg font-semibold">Review notes</p>
          </div>
          <p className="text-sm font-semibold text-ink-muted">
            {station.reviewHistory.length === 0 ? "No decisions yet" : `${station.reviewHistory.length} ${station.reviewHistory.length === 1 ? "decision" : "decisions"}`}
          </p>
        </div>

        {station.reviewHistory.length > 0 && (
          <ol
            // About six notes fit. Older ones are scrolled to, by mouse or keyboard.
            aria-label="Review history"
            tabIndex={station.reviewHistory.length > 6 ? 0 : undefined}
            className={cn("grid", station.reviewHistory.length > 6 && "focus-ring max-h-96 overflow-y-auto pr-2")}
          >
            {station.reviewHistory.map((h, i) => {
              const last = i === station.reviewHistory.length - 1;
              return (
                <li key={`${h.reviewedAt}-${i}`} className="grid grid-cols-[9rem_1rem_minmax(0,1fr)_auto] items-start gap-x-4 text-sm">
                  <time dateTime={h.reviewedAt} className="pt-0.5 text-ink-muted tabular-nums">
                    {formatTimelineDate(h.reviewedAt)}
                  </time>
                  <div className={cn("relative flex justify-center pt-1.5", !last && "pb-6")}>
                    <span className={cn("size-2.5 rounded-full", DECISION_DOT[h.decision])} aria-hidden />
                    {!last && <span className="absolute bottom-0 top-4 w-px bg-line" aria-hidden />}
                  </div>
                  <div className={cn("grid min-w-0 gap-0.5", !last && "pb-6")}>
                    <p className="font-semibold">{h.change ? `Changes ${h.decision}` : DECISION_LABEL[h.decision]}</p>
                    <p className="break-words text-ink-secondary">{h.note ? h.note : "No note."}</p>
                  </div>
                  {i === 0 ? <span className="rounded-full bg-[var(--status-available-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-available)]">Latest</span> : <span />}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}

const APPROVAL_LABEL: Record<NonNullable<OwnerStanding["ownerStatus"]> | "none", string> = {
  approved: "Approved",
  pending: "Awaiting approval",
  rejected: "Rejected",
  none: "Not recorded",
};

/** The plan in one line: what it is, and whether it is running, waiting, cancelled or over. */
const planSummary = (s: OwnerStanding): string => {
  const sub = s.subscription;
  if (!sub) return "No plan chosen";
  const model = MODEL_LABEL[sub.model];
  if (sub.status === "active") return sub.cancelledAt ? `${model}, cancelled (still running)` : model;
  if (sub.status === "pending") return `${model}, waiting for payment or terms`;
  if (sub.status === "expired") return `${model}, expired`;
  return `${model}, ended${sub.endedReason ? ` (${sub.endedReason.toLowerCase()})` : ""}`;
};

/** When the plan stops: the paid-until date for a monthly plan, nothing for a commission plan. */
const planEnds = (s: OwnerStanding): string => {
  const sub = s.subscription;
  if (!sub) return "—";
  if (sub.model === "commission") return sub.status === "active" ? "No end date" : formatPlanDate(sub.endedAt);
  return formatPlanDate(sub.expiryDate);
};

function StandingRow({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <dt className="text-ink-muted">{label}</dt>
      <dd className={cn("text-right font-semibold", tone === "bad" && "text-[var(--status-offline)]")}>{value}</dd>
    </div>
  );
}
