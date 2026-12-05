import { ArrowLeft, Mail, MapPin, Phone, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { PageHeading } from "../../components/ui/page-heading";
import { Textarea } from "../../components/ui/form";
import { notify } from "../../lib/notify";
import { getStationForReview, reviewStation, type StationForReview } from "../../services/admin.service";
import StationLocationMap from "../../modules/station/components/StationLocationMap";
import { ReviewStatusBadge } from "../../modules/station/components/ReviewStatusBadge";
import { PROVIDER_LABEL } from "../../modules/station/labels";
import { StatusBadge } from "../../components/ui/status-badge";
import { APP_ROUTES } from "../../constants/appRoutes";
import { parseApiError } from "../../utils/apiError";

type Decision = "approved" | "rejected" | "needs_correction";

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" };
const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, DATE_FORMAT) : "Not yet");

const NOTE_COPY: Record<Exclude<Decision, "approved">, { button: string; prompt: string }> = {
  needs_correction: { button: "Ask for correction", prompt: "What does the owner need to fix? They will see this note." },
  rejected: { button: "Reject", prompt: "Why is this station rejected? The owner will see this note." },
};

/** Everything the admin needs to decide on one station profile: details, owner, location and the decision. */
export default function StationReviewDetail() {
  const { id = "" } = useParams();
  const [station, setStation] = useState<StationForReview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noting, setNoting] = useState<Exclude<Decision, "approved"> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<Decision | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStationForReview(id)
      .then((s) => !cancelled && setStation(s))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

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

  const submitNote = () => {
    if (!noting) return;
    const text = note.trim();
    if (!text) {
      notify.error("Add a note explaining the decision.");
      return;
    }
    decide(noting, text);
  };

  const backLink = (
    <Link to={APP_ROUTES.ADMIN.STATIONS} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to station reviews
    </Link>
  );

  if (loadError) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="alert" className="text-sm text-ink-secondary">{loadError}</p>
      </div>
    );
  }
  if (!station) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="status" className="text-sm text-ink-secondary">Loading station…</p>
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      {backLink}
      <PageHeading
        eyebrow="Station review"
        title={station.name}
        description={`Submitted ${formatDate(station.createdAt)} by ${station.owner.name}.`}
      />

      <div className="flex flex-wrap items-center gap-3">
        <ReviewStatusBadge status={station.reviewStatus} />
        <StatusBadge status={station.status} />
        {station.blocked && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">Blocked · hidden from drivers</span>
        )}
      </div>
      {station.blocked && station.blockReason && (
        <p className="rounded-xl border border-line p-3 text-sm text-ink-secondary">
          <span className="font-semibold text-ink">Block reason: </span>
          {station.blockReason}
        </p>
      )}

      <Card className="grid gap-4">
        <p className="text-lg font-semibold">Review notes</p>
        {station.reviewHistory.length === 0 ? (
          <p className="text-sm text-ink-secondary">No decisions yet.</p>
        ) : (
          <ol className="grid gap-3">
            {station.reviewHistory.map((h, i) => (
              <li key={`${h.reviewedAt}-${i}`} className="grid gap-1 rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ReviewStatusBadge status={h.decision} />
                  <span className="text-xs text-ink-muted">{formatDate(h.reviewedAt)}</span>
                </div>
                {h.note ? <p className="text-sm text-ink-secondary">{h.note}</p> : <p className="text-sm text-ink-muted">No note.</p>}
              </li>
            ))}
          </ol>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid gap-6">
          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Location</p>
            <StationLocationMap position={[station.latitude, station.longitude]} label={`Map of ${station.name}`} />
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

        <div className="grid content-start gap-6">
          <Card className="grid gap-3">
            <p className="text-lg font-semibold">Owner</p>
            <p className="font-semibold">{station.owner.name}</p>
            <p className="text-sm text-ink-secondary">{PROVIDER_LABEL[station.providerType]}</p>
            <p className="flex items-center gap-2 break-all text-sm text-ink-secondary"><Mail className="size-4 shrink-0" aria-hidden />{station.owner.email}</p>
            {station.owner.phone ? (
              <p className="flex items-center gap-2 text-sm text-ink-secondary"><Phone className="size-4 shrink-0" aria-hidden />{station.owner.phone}</p>
            ) : (
              <p className="text-sm text-ink-muted">No phone number on the account.</p>
            )}
          </Card>

          <Card className="grid gap-2 text-sm">
            <p className="text-lg font-semibold">History</p>
            <p><span className="text-ink-secondary">Submitted:</span> {formatDate(station.createdAt)}</p>
            <p><span className="text-ink-secondary">Last changed:</span> {formatDate(station.updatedAt)}</p>
            <p><span className="text-ink-secondary">Last reviewed:</span> {formatDate(station.reviewedAt)}</p>
          </Card>

          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Decision</p>
            {noting ? (
              <div className="grid gap-3">
                <label htmlFor="detail-note" className="text-sm font-semibold">{NOTE_COPY[noting].prompt}</label>
                <Textarea id="detail-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                <div className="flex justify-end gap-3">
                  <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => { setNoting(null); setNote(""); }}>Cancel</Button>
                  <Button size="sm" isLoading={busy === noting} disabled={busy !== null} onClick={submitNote}>{NOTE_COPY[noting].button}</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-3">
                {station.reviewStatus !== "approved" && station.reviewStatus !== "rejected" && (
                  <Button size="sm" isLoading={busy === "approved"} disabled={busy !== null} onClick={() => decide("approved")}>Approve</Button>
                )}
                {station.reviewStatus !== "needs_correction" && (
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => { setNoting("needs_correction"); setNote(""); }}>Ask for correction</Button>
                )}
                {station.reviewStatus !== "rejected" && station.reviewStatus !== "approved" && (
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => { setNoting("rejected"); setNote(""); }}>Reject</Button>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
