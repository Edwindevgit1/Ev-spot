import { Ban, BadgeCheck, ChevronRight, Clock, Mail, Phone, Search, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { approveStationOwner, blockStationOwner, getStationOwners, rejectStationOwner, unblockStationOwner, type StationOwner } from "../services/admin.service";
import { parseApiError } from "../../../utils/apiError";

type ConfirmAction = { owner: StationOwner; action: "reject" | "block" | "unblock" };
type OwnerFilter = "all" | "pending" | "approved" | "rejected" | "blocked";

const FILTERS: { value: OwnerFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "blocked", label: "Blocked" },
];

/** Blocked is its own state: a blocked owner appears under Blocked, not under their approval tab. */
const inFilter = (o: StationOwner, filter: OwnerFilter): boolean => {
  switch (filter) {
    case "all":
      return true;
    case "blocked":
      return o.blocked;
    case "approved":
      return o.ownerStatus === "approved" && !o.blocked;
    default:
      return o.ownerStatus === filter && !o.blocked;
  }
};

/** The question each confirmable action asks before it runs. */
const CONFIRM_COPY = {
  reject: {
    title: "Reject this station owner?",
    description: (name: string) => `${name} won't be able to list charging stations. They will be told by notification.`,
    confirmLabel: "Reject",
    cancelLabel: "Keep pending",
  },
  block: {
    title: "Block this station owner?",
    description: (name: string) => `${name} will be signed out and can't log in until you unblock them. They will be told by notification.`,
    confirmLabel: "Block",
    cancelLabel: "Keep active",
  },
  unblock: {
    title: "Unblock this station owner?",
    description: (name: string) => `${name} will be able to log in again. They will be told by notification.`,
    confirmLabel: "Unblock",
    cancelLabel: "Keep blocked",
  },
} as const;

/** Station owners and their review status. Admins approve or reject pending owners, and block or unblock owners. */
export default function StationOwners() {
  const [owners, setOwners] = useState<StationOwner[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The owner whose action is running, so only that row shows a spinner and the other buttons wait. */
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<OwnerFilter>("all");

  useEffect(() => {
    let cancelled = false;
    getStationOwners()
      .then((o) => !cancelled && setOwners(o))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  /** Runs one action on an owner, puts the server's copy of the owner back in the list, and reports the outcome. */
  const run = async (id: string, action: (id: string) => Promise<StationOwner>, success: string) => {
    setBusy(id);
    try {
      const updated = await action(id);
      setOwners((list) => list?.map((o) => (o.id === updated.id ? updated : o)) ?? null);
      notify.success(success);
      return true;
    } catch (e) {
      notify.error(parseApiError(e).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const approve = (id: string) => run(id, approveStationOwner, "Station owner approved.");

  const confirmAction = async () => {
    if (!confirm) return;
    const { owner, action } = confirm;
    const done =
      action === "reject"
        ? await run(owner.id, rejectStationOwner, "Station owner rejected.")
        : action === "block"
          ? await run(owner.id, blockStationOwner, "Station owner blocked.")
          : await run(owner.id, unblockStationOwner, "Station owner unblocked.");
    if (done) setConfirm(null);
  };

  const pending = owners?.filter((o) => o.ownerStatus === "pending").length ?? 0;
  /** Matches the name or the email, ignoring case and surrounding spaces. */
  const term = query.trim().toLowerCase();
  const byStatus = owners?.filter((o) => inFilter(o, filter)) ?? null;
  const shown = term ? (byStatus?.filter((o) => o.name.toLowerCase().includes(term) || o.email.toLowerCase().includes(term)) ?? null) : byStatus;

  return (
    <div className="grid gap-8">
      <PageHeading
        eyebrow="Admin"
        title="Station owners"
        description={owners ? (pending ? `${pending} waiting for review.` : "No owners waiting for review.") : "People who list charging stations on EV Spot."}
      />
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {owners && owners.length > 0 && (
        <div role="tablist" aria-label="Filter station owners by status" className="flex flex-wrap gap-2">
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
      )}
      {owners && owners.length > 0 && (
        <Input
          type="search"
          aria-label="Search station owners by name or email"
          placeholder="Search by name or email"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          leftIcon={<Search className="size-4" aria-hidden />}
        />
      )}
      {owners && owners.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No station owners have signed up yet.</p>
        </Card>
      )}
      {owners && owners.length > 0 && shown && shown.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">{term ? `No owners match “${query.trim()}”.` : "No owners in this group."}</p>
        </Card>
      )}
      <ul className="grid gap-3">
        {shown?.map((o) => (
          <li key={o.id}>
            <Card className="flex flex-wrap items-center justify-between gap-4 !p-4">
              <div className="min-w-0 grid gap-1">
                <Link to={APP_ROUTES.ADMIN.OWNER_DETAIL.replace(":id", o.id)} className="inline-flex max-w-full items-center gap-1 font-semibold hover:underline">
                  <span className="truncate">{o.name}</span>
                  <ChevronRight className="size-4 shrink-0" aria-hidden />
                </Link>
                <p className="flex items-center gap-2 text-sm text-ink-secondary">
                  <Mail className="size-4 shrink-0" />
                  <span className="break-all">{o.email}</span>
                </p>
                {o.phone && (
                  <p className="flex items-center gap-2 text-sm text-ink-secondary">
                    <Phone className="size-4 shrink-0" />
                    {o.phone}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {o.blocked && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
                    <Ban className="size-3.5" /> Blocked
                  </span>
                )}
                {o.ownerStatus === "approved" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-available-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-available)]">
                    <BadgeCheck className="size-3.5" /> Approved
                  </span>
                )}
                {o.ownerStatus === "rejected" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
                    <XCircle className="size-3.5" /> Rejected
                  </span>
                )}
                {o.ownerStatus === "pending" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-busy-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-busy)]">
                    <Clock className="size-3.5" /> Pending
                  </span>
                )}

                {o.blocked ? (
                  <Button size="sm" isLoading={busy === o.id} disabled={busy !== null} onClick={() => setConfirm({ owner: o, action: "unblock" })}>
                    Unblock
                  </Button>
                ) : (
                  <>
                    {o.ownerStatus === "approved" && (
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirm({ owner: o, action: "block" })}>
                        Block
                      </Button>
                    )}
                    {o.ownerStatus === "pending" && (
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirm({ owner: o, action: "reject" })}>
                        Reject
                      </Button>
                    )}
                    {o.ownerStatus !== "approved" && (
                      <Button size="sm" isLoading={busy === o.id} disabled={busy !== null} onClick={() => approve(o.id)}>
                        Approve
                      </Button>
                    )}
                  </>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? CONFIRM_COPY[confirm.action].title : ""}
        description={confirm ? CONFIRM_COPY[confirm.action].description(confirm.owner.name) : undefined}
        confirmLabel={confirm ? CONFIRM_COPY[confirm.action].confirmLabel : "Confirm"}
        cancelLabel={confirm ? CONFIRM_COPY[confirm.action].cancelLabel : "Cancel"}
        busy={busy !== null}
        onConfirm={confirmAction}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
