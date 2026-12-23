import { ArrowLeft, BadgeCheck, Ban, Clock, Crown, Mail, MailWarning, Phone, ShieldCheck, Store, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { ROLE_LABEL } from "../../user/constants/roles";
import { getUser, type AdminUser } from "../services/admin.service";
import { parseApiError } from "../../../utils/apiError";
import { UserActivity } from "./UserActivity";

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, DATE_FORMAT) : "Not yet");

/** One account on EV Spot, read only. Owners link to their station owner page, where their stations are listed. */
export default function AdminUserDetail() {
  const { id = "" } = useParams();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getUser(id)
      .then((u) => !cancelled && setUser(u))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const backLink = (
    <Link to={APP_ROUTES.ADMIN.USERS} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to users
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
  if (!user) {
    return (
      <div className="grid gap-6">
        {backLink}
        <p role="status" className="text-sm text-ink-secondary">
          Loading user…
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      {backLink}
      <PageHeading eyebrow={user.superAdmin ? "Super admin" : ROLE_LABEL[user.role]} title={user.name} description={`Joined ${formatDate(user.createdAt)}.`} />

      <div className="flex flex-wrap items-center gap-3">
        {user.superAdmin && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--sage)] px-3 py-1 text-xs font-semibold text-[var(--forest)]">
            <Crown className="size-3.5" aria-hidden /> Super admin
          </span>
        )}
        {user.role === "admin" && !user.superAdmin && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <ShieldCheck className="size-3.5" aria-hidden /> Admin
          </span>
        )}
        {user.role === "owner" && user.ownerStatus === "approved" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-available-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-available)]">
            <BadgeCheck className="size-3.5" aria-hidden /> Approved
          </span>
        )}
        {user.role === "owner" && user.ownerStatus === "pending" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-busy-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-busy)]">
            <Clock className="size-3.5" aria-hidden /> Pending
          </span>
        )}
        {user.role === "owner" && user.ownerStatus === "rejected" && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <XCircle className="size-3.5" aria-hidden /> Rejected
          </span>
        )}
        {user.blocked && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <Ban className="size-3.5" aria-hidden /> Blocked
          </span>
        )}
        {!user.emailVerified && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-secondary">
            <MailWarning className="size-3.5" aria-hidden /> Email not verified
          </span>
        )}
      </div>

      <Card className="grid gap-3">
        <p className="text-lg font-semibold">Account</p>
        <p className="flex items-center gap-2 break-all text-sm text-ink-secondary">
          <Mail className="size-4 shrink-0" aria-hidden />
          {user.email}
        </p>
        {user.phone ? (
          <p className="flex items-center gap-2 text-sm text-ink-secondary">
            <Phone className="size-4 shrink-0" aria-hidden />
            {user.phone}
          </p>
        ) : (
          <p className="text-sm text-ink-muted">No phone number on the account.</p>
        )}
        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted">Role</dt>
            <dd>{ROLE_LABEL[user.role]}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Joined</dt>
            <dd>{formatDate(user.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Email</dt>
            <dd>{user.emailVerified ? "Verified" : "Not verified"}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Access</dt>
            <dd>{user.blocked ? "Blocked" : "Active"}</dd>
          </div>
        </dl>
      </Card>

      {user.role === "user" && (
        <section aria-label="Driver activity" className="grid gap-3">
          <p className="text-lg font-semibold">Activity</p>
          <UserActivity userId={user.id} />
        </section>
      )}

      {user.role === "owner" && (
        <Card className="grid gap-3">
          <p className="text-lg font-semibold">Station owner</p>
          <p className="text-sm text-ink-secondary">Their stations and approval decisions are on the station owner page.</p>
          <Link to={APP_ROUTES.ADMIN.OWNER_DETAIL.replace(":id", user.id)} className="inline-flex w-fit items-center gap-2 text-sm font-semibold hover:underline">
            <Store className="size-4" aria-hidden /> View station owner
          </Link>
        </Card>
      )}
    </div>
  );
}
