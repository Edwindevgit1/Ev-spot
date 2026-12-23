import { ArrowLeft, Ban, BadgeCheck, ChevronRight, Clock, Mail, MapPin, Phone, XCircle, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { StatusBadge } from "../../../components/ui/status-badge";
import { ReviewStatusBadge } from "../../station/components/ReviewStatusBadge";
import { PROVIDER_LABEL } from "../../station/constants/labels";
import { getStationOwner, type StationOwnerDetail as OwnerDetail } from "../services/admin.service";
import { parseApiError } from "../../../utils/apiError";

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, DATE_FORMAT) : "Not yet");

/** One station owner: their account and approval, and every station they have listed. Admins read it; decisions stay on the owner list. */
export default function StationOwnerDetail() {
  const { id = "" } = useParams();
  const [detail, setDetail] = useState<OwnerDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStationOwner(id)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const backLink = (
    <Link to={APP_ROUTES.ADMIN.OWNERS} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to station owners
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
  if (!detail) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="status" className="text-sm text-ink-secondary">
          Loading owner…
        </p>
      </div>
    );
  }

  const { owner, stations } = detail;

  return (
    <div className="grid gap-8">
      {backLink}
      <PageHeading eyebrow="Station owner" title={owner.name} description={`Joined ${formatDate(owner.createdAt)}.`} />

      <div className="flex flex-wrap items-center gap-3">
        {owner.blocked && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <Ban className="size-3.5" aria-hidden /> Blocked
          </span>
        )}
        {owner.ownerStatus === "approved" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-available-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-available)]">
            <BadgeCheck className="size-3.5" aria-hidden /> Approved
          </span>
        )}
        {owner.ownerStatus === "pending" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-busy-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-busy)]">
            <Clock className="size-3.5" aria-hidden /> Pending
          </span>
        )}
        {owner.ownerStatus === "rejected" && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <XCircle className="size-3.5" aria-hidden /> Rejected
          </span>
        )}
      </div>

      <Card className="grid gap-3">
        <p className="text-lg font-semibold">Owner</p>
        <p className="flex items-center gap-2 break-all text-sm text-ink-secondary">
          <Mail className="size-4 shrink-0" aria-hidden />
          {owner.email}
        </p>
        {owner.phone ? (
          <p className="flex items-center gap-2 text-sm text-ink-secondary">
            <Phone className="size-4 shrink-0" aria-hidden />
            {owner.phone}
          </p>
        ) : (
          <p className="text-sm text-ink-muted">No phone number on the account.</p>
        )}
      </Card>

      <Card className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-lg font-semibold">Stations</p>
          <p className="text-sm font-semibold text-ink-muted">{stations.length === 0 ? "No stations listed" : `${stations.length} ${stations.length === 1 ? "station" : "stations"}`}</p>
        </div>

        {stations.length > 0 && (
          <ul className="grid gap-3">
            {stations.map((s) => (
              <li key={s.id}>
                <Link
                  to={APP_ROUTES.ADMIN.STATION_DETAIL.replace(":id", s.id)}
                  state={{ from: { path: APP_ROUTES.ADMIN.OWNER_DETAIL.replace(":id", id), label: "station owner" } }}
                  className="grid gap-3 rounded-xl border border-line p-4 transition-colors hover:bg-surface-hover"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 grid gap-1">
                      <p className="inline-flex max-w-full items-center gap-1 font-semibold">
                        <span className="truncate">{s.name}</span>
                        <ChevronRight className="size-4 shrink-0" aria-hidden />
                      </p>
                      {s.code && <p className="font-mono text-xs text-ink-secondary">{s.code}</p>}
                      <p className="flex items-start gap-2 break-words text-sm text-ink-secondary">
                        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                        {s.address}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {PROVIDER_LABEL[s.providerType]} · listed {formatDate(s.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {s.blocked && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
                          <Ban className="size-3.5" aria-hidden /> Blocked
                        </span>
                      )}
                      <ReviewStatusBadge status={s.reviewStatus} />
                      <StatusBadge status={s.status} />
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
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
