import { AnimatePresence, motion } from "framer-motion";
import { LayoutDashboard, LogOut, MapPin, Store, Menu, Receipt, ShieldCheck, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";
import { cn } from "../../lib/utils";
import { ThemeToggle } from "../../theme/ThemeToggle";
import { useAdminAttentionCounts, type AdminAttentionCounts } from "../../modules/admin/hooks/useAdminAttentionCounts";

const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sage)]";
/** `attention` names the count of things waiting for an admin on that page, shown as a badge. */
const ITEMS: { to: string; label: string; Icon: LucideIcon; end?: boolean; attention?: keyof AdminAttentionCounts }[] = [
  { to: APP_ROUTES.ADMIN.DASHBOARD, label: "Dashboard", Icon: LayoutDashboard, end: true },
  { to: APP_ROUTES.ADMIN.OWNERS, label: "Station owners", Icon: Store, attention: "owners" },
  { to: APP_ROUTES.ADMIN.STATIONS, label: "Stations", Icon: MapPin, attention: "stations" },
  { to: APP_ROUTES.ADMIN.SUBSCRIPTIONS, label: "Subscriptions", Icon: Receipt },
  { to: APP_ROUTES.ADMIN.PAYMENTS, label: "Payments", Icon: Wallet, attention: "payments" },
  { to: APP_ROUTES.ADMIN.USERS, label: "Users", Icon: Users },
];

/** The badge text: the count, or "9+" past nine. Nothing is shown for zero. */
const badgeText = (n: number) => (n > 9 ? "9+" : String(n));

interface Props {
  name: string;
  email: string;
  onLogout: () => void;
}

/** Width of the desktop sidebar. The layout pads its content by the same amount. */
export const ADMIN_SIDEBAR_WIDTH = "md:pl-64";

/**
 * Admin sidebar in the dock's forest-and-cream design. Desktop: fixed, full height down the whole left edge.
 * Mobile: a menu button opens the same panel as a drawer.
 */
export function AdminSidebar({ name, email, onLogout }: Props) {
  const [drawer, setDrawer] = useState(false);
  const { pathname } = useLocation();
  const attention = useAdminAttentionCounts(pathname);
  const totalAttention = attention.owners + attention.stations + attention.payments;

  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const panel = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-2.5 px-2 pt-1 font-semibold tracking-tight">
        <span className="grid size-9 place-items-center rounded-xl bg-[var(--sage)] text-[var(--forest)]" aria-hidden>
          <ShieldCheck className="size-5" />
        </span>
        EV Spot Admin
      </div>

      <nav aria-label="Admin" className="grid gap-1.5">
        {ITEMS.map(({ to, label, Icon, end, attention: key }) => {
          const count = key ? attention[key] : 0;
          return (
            <NavLink
              key={to}
              to={to}
              end={end}
              aria-label={count > 0 ? `${label}, ${count} waiting for action` : label}
              className={({ isActive }) =>
                cn(
                  "flex h-12 items-center gap-3 rounded-full px-4 text-[11px] font-bold uppercase tracking-[0.18em] transition-colors",
                  ring,
                  isActive ? "bg-[var(--sage)] text-[var(--forest)]" : "hover:bg-[color-mix(in_oklab,var(--cream)_12%,transparent)]",
                )
              }
            >
              <Icon className="size-4" strokeWidth={1.75} />
              {label}
              {count > 0 && (
                <span className="ml-auto grid min-w-6 place-items-center rounded-full bg-[var(--earth)] px-1.5 text-[11px] leading-5 tracking-normal text-[var(--cream)]" aria-hidden>
                  {badgeText(count)}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="mt-auto grid gap-4 border-t border-[color-mix(in_oklab,var(--cream)_15%,transparent)] pt-4">
        <div className="min-w-0 px-2">
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className="truncate text-xs opacity-75">{email}</p>
        </div>
        <div className="flex items-center justify-between px-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-80">Theme</span>
          <ThemeToggle />
        </div>
        <button
          type="button"
          onClick={onLogout}
          className={cn("flex h-12 items-center gap-3 rounded-full px-4 text-[11px] font-bold uppercase tracking-[0.18em] hover:bg-[color-mix(in_oklab,var(--cream)_12%,transparent)]", ring)}
        >
          <LogOut className="size-4" strokeWidth={1.75} /> Log out
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        aria-label="Admin sidebar"
        className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-[color-mix(in_oklab,var(--cream)_15%,transparent)] bg-[var(--forest)] text-[var(--cream)] md:block"
      >
        {panel}
      </aside>

      <button
        type="button"
        aria-label="Open menu"
        aria-expanded={drawer}
        onClick={() => setDrawer(true)}
        className={cn("dock-bar fixed left-3 top-3 z-40 grid size-11 place-items-center text-[var(--cream)] md:hidden", ring)}
      >
        <Menu className="size-5" />
        {totalAttention > 0 && <span className="absolute right-2 top-2 size-2.5 rounded-full bg-[var(--earth)] ring-2 ring-[var(--forest)]" aria-hidden />}
      </button>
      <AnimatePresence>
        {drawer && (
          <>
            <motion.div className="fixed inset-0 z-[60] bg-black/40 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)} aria-hidden />
            <motion.aside
              role="dialog"
              aria-label="Menu"
              className="fixed inset-y-0 left-0 z-[61] w-72 max-w-[85vw] bg-[var(--forest)] text-[var(--cream)] shadow-[0_20px_50px_-15px_rgb(1_71_46/0.6)] md:hidden"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "tween", duration: 0.2 }}
            >
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setDrawer(false)}
                className={cn("absolute right-3 top-4 grid size-9 place-items-center rounded-full hover:bg-[color-mix(in_oklab,var(--cream)_15%,transparent)]", ring)}
              >
                <X className="size-4" />
              </button>
              {panel}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
