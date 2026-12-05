import { BadgeCheck, Clock, Mail, Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { PageHeading } from "../../components/ui/page-heading";
import { notify } from "../../lib/notify";
import { approveStationOwner, getStationOwners, type StationOwner } from "../../services/admin.service";
import { parseApiError } from "../../utils/apiError";

/** Station owners and their review status. Admins approve pending owners here. */
export default function StationOwners() {
  const [owners, setOwners] = useState<StationOwner[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStationOwners()
      .then((o) => !cancelled && setOwners(o))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  const approve = async (id: string) => {
    setApproving(id);
    try {
      const updated = await approveStationOwner(id);
      setOwners((list) => list?.map((o) => (o.id === id ? updated : o)) ?? null);
      notify.success("Station owner approved.");
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setApproving(null);
    }
  };

  const pending = owners?.filter((o) => o.ownerStatus === "pending").length ?? 0;

  return (
    <div className="grid gap-8">
      <PageHeading
        eyebrow="Admin"
        title="Station owners"
        description={owners ? (pending ? `${pending} waiting for review.` : "No owners waiting for review.") : "People who list charging stations on EV Spot."}
      />
      {loadError && <p role="alert" className="text-sm text-ink-secondary">{loadError}</p>}
      {owners && owners.length === 0 && <Card><p className="text-sm text-ink-secondary">No station owners have signed up yet.</p></Card>}
      <ul className="grid gap-3">
        {owners?.map((o) => (
          <li key={o.id}>
            <Card className="flex flex-wrap items-center justify-between gap-4 !p-4">
              <div className="min-w-0 grid gap-1">
                <p className="truncate font-semibold">{o.name}</p>
                <p className="flex items-center gap-2 text-sm text-ink-secondary"><Mail className="size-4 shrink-0" /><span className="break-all">{o.email}</span></p>
                {o.phone && <p className="flex items-center gap-2 text-sm text-ink-secondary"><Phone className="size-4 shrink-0" />{o.phone}</p>}
              </div>
              <div className="flex items-center gap-3">
                {o.ownerStatus === "approved" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-available-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-available)]"><BadgeCheck className="size-3.5" /> Approved</span>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-busy-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-busy)]"><Clock className="size-3.5" /> Pending</span>
                    <Button size="sm" isLoading={approving === o.id} disabled={approving !== null} onClick={() => approve(o.id)}>Approve</Button>
                  </>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
