import { Download, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { ROLE_LABEL } from "../../user/constants/roles";
import { blockAdmin, blockUser, getUsers, makeAdmin, removeAdmin, unblockAdmin, unblockUser, type AdminUser } from "../services/admin.service";
import type { Role } from "../../../types/auth.types";
import { parseApiError } from "../../../utils/apiError";

const PAGE_SIZE = 10;

type RoleFilter = "all" | Role;
type StatusFilter = "all" | "active" | "blocked";
type SortOrder = "newest" | "oldest";
type UserAction = "make" | "remove" | "block" | "unblock";
type ConfirmAction = { user: AdminUser; action: UserAction };

const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "user", label: "Drivers" },
  { value: "owner", label: "Station owners" },
  { value: "admin", label: "Admins" },
];

/** The question each action asks before it runs. Block and unblock work the same for drivers, owners and admins. */
const CONFIRM_COPY = {
  make: {
    title: "Make this driver an admin?",
    description: (name: string) => `${name} will be able to sign in to the admin area and manage stations and owners. They will be told by notification.`,
    confirmLabel: "Make admin",
    cancelLabel: "Cancel",
  },
  remove: {
    title: "Remove admin access?",
    description: (name: string) => `${name} will be signed out of the admin area and becomes a driver. They will be told by notification.`,
    confirmLabel: "Remove admin",
    cancelLabel: "Keep admin",
  },
  block: {
    title: "Block this user?",
    description: (name: string) => `${name} will be signed out and can't log in until you unblock them. They will be told by notification.`,
    confirmLabel: "Block",
    cancelLabel: "Keep active",
  },
  unblock: {
    title: "Unblock this user?",
    description: (name: string) => `${name} will be able to log in again. They will be told by notification.`,
    confirmLabel: "Unblock",
    cancelLabel: "Keep blocked",
  },
} as const;

const ACTION_LABEL: Record<UserAction, string> = { make: "Make admin", remove: "Remove admin", block: "Block", unblock: "Unblock" };
const SUCCESS: Record<UserAction, string> = {
  make: "Admin access granted.",
  remove: "Admin access removed.",
  block: "User blocked.",
  unblock: "User unblocked.",
};

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, DATE_FORMAT);
/** The account's registration day in the viewer's local time, as YYYY-MM-DD, for comparing with the date inputs. */
const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

/** Quotes one CSV cell: wraps it in quotes when needed and doubles any quote inside it. */
const csvCell = (value: string | undefined) => {
  const text = value ?? "";
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Every account on EV Spot, as a table with search, filters, sorting, CSV export and pages of 10. */
export default function AdminUsers() {
  const me = useAppSelector((s) => s.auth.user);
  const isSuperAdmin = !!me?.superAdmin;
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The account whose action is running, so only that row shows a spinner and the other buttons wait. */
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<SortOrder>("newest");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    getUsers()
      .then((u) => !cancelled && setUsers(u))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  // Any change to what is listed starts again from page 1.
  useEffect(() => {
    setPage(1);
  }, [query, roleFilter, statusFilter, from, to, sort]);

  /** Everything the filters and search leave, in the chosen order. Export uses this whole list. */
  const filtered = useMemo(() => {
    if (!users) return null;
    const term = query.trim().toLowerCase();
    const list = users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false;
      if (statusFilter === "active" && u.blocked) return false;
      if (statusFilter === "blocked" && !u.blocked) return false;
      const day = localDay(u.createdAt);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (!term) return true;
      return u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term) || (u.phone ?? "").toLowerCase().includes(term);
    });
    // The server sends newest first.
    return sort === "newest" ? list : [...list].reverse();
  }, [users, query, roleFilter, statusFilter, from, to, sort]);

  const pageCount = Math.max(1, Math.ceil((filtered?.length ?? 0) / PAGE_SIZE));
  /** Keeps the page in range when a change leaves fewer pages than the current one. */
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageUsers = filtered?.slice(pageStart, pageStart + PAGE_SIZE) ?? [];

  const ACTIONS: Record<UserAction, (id: string) => Promise<AdminUser>> = {
    make: makeAdmin,
    remove: removeAdmin,
    // Admins are blocked by a super admin route; everyone else by the admin user route.
    block: (id) => (users?.find((u) => u.id === id)?.role === "admin" ? blockAdmin(id) : blockUser(id)),
    unblock: (id) => (users?.find((u) => u.id === id)?.role === "admin" ? unblockAdmin(id) : unblockUser(id)),
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    const { user, action } = confirm;
    setBusy(user.id);
    try {
      const updated = await ACTIONS[action](user.id);
      setUsers((list) => list?.map((u) => (u.id === updated.id ? updated : u)) ?? null);
      notify.success(SUCCESS[action]);
      setConfirm(null);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(null);
    }
  };

  /**
   * Which controls a row shows. Any admin can block a driver or owner. Super admins also make drivers admins,
   * and remove or block admins. Nothing is offered on your own account or on another super admin.
   */
  const actionsFor = (u: AdminUser): UserAction[] => {
    if (u.id === me?.id || u.superAdmin) return [];
    if (u.role !== "admin") return [u.blocked ? "unblock" : "block"];
    if (!isSuperAdmin) return [];
    return u.blocked ? ["unblock", "remove"] : ["block", "remove"];
  };
  /** Super admins can also make a verified driver an admin. */
  const extraActionsFor = (u: AdminUser): UserAction[] => (isSuperAdmin && u.role === "user" && u.emailVerified && !u.blocked ? ["make"] : []);

  /** The action buttons a row or card shows. */
  const actionButtons = (u: AdminUser) =>
    [...extraActionsFor(u), ...actionsFor(u)].map((action) => (
      <Button
        key={action}
        size="sm"
        variant={action === "make" || action === "unblock" ? "default" : "outline"}
        isLoading={busy === u.id && confirm?.action === action}
        disabled={busy !== null}
        onClick={() => setConfirm({ user: u, action })}
      >
        {ACTION_LABEL[action]}
      </Button>
    ));

  const exportCsv = () => {
    if (!filtered || filtered.length === 0) return;
    const header = ["Name", "Email", "Phone", "Registered", "Role", "Status"];
    const rows = filtered.map((u) => [u.name, u.email, u.phone, formatDate(u.createdAt), ROLE_LABEL[u.role], u.blocked ? "Blocked" : "Active"]);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ev-spot-users-${new Date().toLocaleDateString("en-CA")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const selectClass = "h-10 rounded-xl border border-line bg-transparent px-3 text-sm text-ink";

  return (
    <div className="grid gap-8">
      <PageHeading eyebrow="Admin" title="Users" description={users ? `${users.length} ${users.length === 1 ? "account" : "accounts"} on EV Spot.` : "Drivers, station owners and admins."} />
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      {users && users.length > 0 && (
        <>
          <div role="tablist" aria-label="Filter users by role" className="flex flex-wrap gap-2">
            {ROLE_FILTERS.map((f) => (
              <button
                key={f.value}
                role="tab"
                aria-selected={roleFilter === f.value}
                onClick={() => setRoleFilter(f.value)}
                className={cn(
                  "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                  roleFilter === f.value ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
            <Input
              type="search"
              aria-label="Search by name, email or phone"
              placeholder="Name, email or phone"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leftIcon={<Search className="size-4" aria-hidden />}
            />
            <select aria-label="Filter by status" className={selectClass} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="blocked">Blocked</option>
            </select>
            <label className="grid gap-1 text-xs text-ink-muted">
              Registered from
              <input type="date" className={selectClass} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-ink-muted">
              Registered to
              <input type="date" className={selectClass} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
            <select aria-label="Sort users" className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as SortOrder)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-secondary">
              {filtered?.length ?? 0} {filtered?.length === 1 ? "match" : "matches"}
            </p>
            <Button variant="outline" size="sm" disabled={!filtered || filtered.length === 0} onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          </div>
        </>
      )}

      {users && users.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No accounts yet.</p>
        </Card>
      )}
      {users && users.length > 0 && filtered && filtered.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No users match these filters.</p>
        </Card>
      )}

      {pageUsers.length > 0 && (
        <ul className="grid gap-3">
          {pageUsers.map((u) => (
            <li key={u.id}>
              <Card className="!p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Link to={APP_ROUTES.ADMIN.USER_DETAIL.replace(":id", u.id)} className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg text-left hover:opacity-90">
                    <span className="grid min-w-0 gap-0.5">
                      <span className="truncate font-semibold">{u.name}</span>
                      <span className="break-all text-sm text-ink-secondary">{u.email}</span>
                    </span>
                  </Link>
                  <div className="flex flex-wrap items-center gap-2">{actionButtons(u)}</div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {filtered && filtered.length > PAGE_SIZE && (
        <nav aria-label="Users pages" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-secondary">
            Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filtered.length)} of {filtered.length}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
              Previous
            </Button>
            <span className="px-2 text-sm text-ink-secondary" aria-current="page">
              Page {currentPage} of {pageCount}
            </span>
            <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
              Next
            </Button>
          </div>
        </nav>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? CONFIRM_COPY[confirm.action].title : ""}
        description={confirm ? CONFIRM_COPY[confirm.action].description(confirm.user.name) : undefined}
        confirmLabel={confirm ? CONFIRM_COPY[confirm.action].confirmLabel : "Confirm"}
        cancelLabel={confirm ? CONFIRM_COPY[confirm.action].cancelLabel : "Cancel"}
        busy={busy !== null}
        onConfirm={runConfirmed}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
