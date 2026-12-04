import { AnimatePresence, motion, useMotionValue, useSpring, useTransform, type MotionValue } from "framer-motion";
import { Home, LogIn, LogOut, Mail, Phone, ShieldCheck, UserRound, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";
import { useAppSelector } from "../../hooks/reduxHooks";
import { useLogout } from "../../hooks/useLogout";
import { cn } from "../../lib/utils";
import { ThemeToggle } from "../../theme/ThemeToggle";

const ROLE_LABEL = { user: "Driver", owner: "Station owner", admin: "Admin" } as const;
const SPRING = { mass: 0.1, stiffness: 150, damping: 12 };
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sage)]";

/**
 * Floating dock navbar, modelled on thegrounded.co.in (see GROUNDEDCO-DESIGN.md §6).
 * Desktop: round icon buttons that magnify towards the pointer, with a label tooltip.
 * Mobile: a compact pill with labels and a sliding active marker.
 * Slides out of view when scrolling down, back in when scrolling up.
 */
export function DockNav() {
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const lastY = useRef(0);
  const mouseX = useMotionValue(Infinity);
  const { pathname } = useLocation();
  const logout = useLogout();
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setHidden(y > 140 && y > lastY.current);
      lastY.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);
  // While the card is open the dock holds still, so nothing moves under the pointer.
  useEffect(() => {
    if (open) mouseX.set(Infinity);
  }, [open, mouseX]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] md:top-4",
        hidden ? "-translate-y-[150%]" : "translate-y-0",
      )}
    >
      <div ref={wrap} className="pointer-events-auto relative">
        <nav
          aria-label="Site"
          onMouseMove={(e) => !open && mouseX.set(e.clientX)}
          onMouseLeave={() => mouseX.set(Infinity)}
          className="dock-bar hidden h-16 items-start gap-4 px-4 pt-3 md:flex"
        >
          <DockItem mouseX={mouseX} to={APP_ROUTES.PUBLIC.HOME} label="Home" icon={<Home className="size-full" strokeWidth={1.75} />} end />
          <AccountItem mouseX={mouseX} open={open} onToggle={() => setOpen((o) => !o)} />
        </nav>
        <MobileDock open={open} onToggle={() => setOpen((o) => !o)} />
        {/* Outside the nav, so magnifying icons and the dock's pointer tracking never move it. */}
        <AccountPanel open={open} onLogout={logout} />
      </div>
    </div>
  );
}

/** Distance-based size: 40px at rest, 72px under the pointer, back to 40px 150px away. */
function useMagnify(mouseX: MotionValue<number>, ref: React.RefObject<HTMLElement | null>) {
  const distance = useTransform(mouseX, (x) => {
    const b = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 };
    return x - b.x - b.width / 2;
  });
  const size = useSpring(useTransform(distance, [-150, 0, 150], [40, 72, 40]), SPRING);
  const iconSize = useSpring(useTransform(distance, [-150, 0, 150], [20, 34, 20]), SPRING);
  return { size, iconSize };
}

function Tooltip({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: -8, x: "-50%" }}
          animate={{ opacity: 1, y: 0, x: "-50%" }}
          exit={{ opacity: 0, y: -2, x: "-50%" }}
          className="pointer-events-none absolute left-1/2 top-full z-10 mt-2 w-fit whitespace-pre rounded-full bg-[var(--cream)] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--forest)] shadow-md"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Bubble({ mouseX, active, label, icon, showTip = true }: { mouseX: MotionValue<number>; active?: boolean; label: string; icon: ReactNode; showTip?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { size, iconSize } = useMagnify(mouseX, ref);
  const [tip, setTip] = useState(false);
  return (
    <motion.div
      ref={ref}
      style={{ width: size, height: size }}
      onMouseEnter={() => setTip(true)}
      onMouseLeave={() => setTip(false)}
      className={cn(
        "relative flex aspect-square items-center justify-center rounded-full transition-colors",
        active ? "bg-[var(--sage)] text-[var(--forest)]" : "bg-[color-mix(in_oklab,var(--cream)_10%,transparent)] text-[var(--cream)] hover:bg-[color-mix(in_oklab,var(--cream)_20%,transparent)]",
      )}
    >
      <Tooltip show={tip && showTip}>{label}</Tooltip>
      <motion.div style={{ width: iconSize, height: iconSize }} className="flex items-center justify-center">
        {icon}
      </motion.div>
    </motion.div>
  );
}

function DockItem({ mouseX, to, label, icon, end }: { mouseX: MotionValue<number>; to: string; label: string; icon: ReactNode; end?: boolean }) {
  return (
    <NavLink to={to} end={end} aria-label={label} className={cn("rounded-full", ring)}>
      {({ isActive }) => <Bubble mouseX={mouseX} active={isActive} label={label} icon={icon} />}
    </NavLink>
  );
}

/** Last dock item. Its card (AccountPanel) shows the signed-in user's details, or log in / sign up when signed out. */
function AccountItem({ mouseX, open, onToggle }: { mouseX: MotionValue<number>; open: boolean; onToggle: () => void }) {
  const user = useAppSelector((s) => s.auth.user);
  const label = user ? "Profile" : "Account";
  return (
    <button type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={onToggle} className={cn("rounded-full", ring)}>
      <Bubble
        mouseX={mouseX}
        active={open}
        label={label}
        showTip={!open}
        icon={
          user ? (
            <span className="display text-[1.1em] font-semibold leading-none">{user.name.trim().charAt(0).toUpperCase()}</span>
          ) : (
            <UserRound className="size-full" strokeWidth={1.75} />
          )
        }
      />
    </button>
  );
}

function AccountPanel({ open, onLogout }: { open: boolean; onLogout: () => void }) {
  const user = useAppSelector((s) => s.auth.user);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-label="Account details"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.15 }}
          className="absolute right-0 top-full z-10 mt-3 w-72 rounded-3xl border border-line bg-surface p-4 text-ink shadow-[var(--shadow-elevated)]"
        >
          {user ? (
            <>
              <div className="flex items-center gap-3">
                <span className="display grid size-12 shrink-0 place-items-center rounded-2xl bg-primary text-xl text-on-primary" aria-hidden>
                  {user.name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{user.name}</p>
                  <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-accent-tint px-2 py-0.5 text-xs font-semibold text-ink-secondary">
                    {user.role === "admin" && <ShieldCheck className="size-3" />}
                    {ROLE_LABEL[user.role]}
                  </span>
                </div>
              </div>
              <dl className="mt-3 grid gap-2 border-t border-line pt-3 text-sm text-ink-secondary">
                <div className="flex items-center gap-2"><Mail className="size-4 shrink-0" /><dd className="break-all">{user.email}</dd></div>
                {user.phone && <div className="flex items-center gap-2"><Phone className="size-4 shrink-0" /><dd>{user.phone}</dd></div>}
                {user.role === "owner" && user.ownerStatus === "pending" && (
                  <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-xs">Owner account pending admin review.</p>
                )}
              </dl>
              <div className="mt-3 grid gap-1 border-t border-line pt-3">
                <PanelLink to={APP_ROUTES.USER.PROFILE} icon={<UserRound className="size-4" />}>View full profile</PanelLink>
                <button type="button" onClick={onLogout} className="focus-ring flex min-h-10 items-center gap-2 rounded-xl px-3 text-left text-sm font-medium hover:bg-surface-hover">
                  <LogOut className="size-4" /> Log out
                </button>
              </div>
            </>
          ) : (
            <div className="grid gap-1">
              <p className="px-3 pb-2 text-sm text-ink-secondary">Sign in to see your account.</p>
              <PanelLink to={APP_ROUTES.PUBLIC.LOGIN} icon={<LogIn className="size-4" />}>Log in</PanelLink>
              <PanelLink to={APP_ROUTES.PUBLIC.SIGNUP} icon={<UserRoundPlus className="size-4" />}>Sign up</PanelLink>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
            <span className="eyebrow">Theme</span>
            <ThemeToggle />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function PanelLink({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Link to={to} className="focus-ring flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium hover:bg-surface-hover">
      {icon} {children}
    </Link>
  );
}

/** Below md: labelled pill; the sage marker slides between items. Account toggles the same card. */
function MobileDock({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const user = useAppSelector((s) => s.auth.user);
  const { pathname } = useLocation();
  const item = "relative flex h-11 items-center gap-2 rounded-full px-4 text-[11px] font-bold uppercase tracking-[0.18em] transition-colors";
  const homeActive = pathname === APP_ROUTES.PUBLIC.HOME && !open;
  const marker = <motion.span layoutId="dock-mobile-marker" transition={{ type: "spring", stiffness: 380, damping: 32 }} className="absolute inset-0 rounded-full bg-[var(--sage)]" aria-hidden />;
  return (
    <nav aria-label="Site" className="dock-bar flex items-center gap-1 p-1 md:hidden">
      <Link to={APP_ROUTES.PUBLIC.HOME} aria-current={homeActive ? "page" : undefined} className={cn(item, ring, homeActive ? "text-[var(--forest)]" : "text-[color-mix(in_oklab,var(--cream)_85%,transparent)]")}>
        {homeActive && marker}
        <Home className="relative size-4" strokeWidth={1.75} />
        <span className="relative">Home</span>
      </Link>
      <button type="button" aria-expanded={open} aria-haspopup="dialog" onClick={onToggle} className={cn(item, ring, open ? "text-[var(--forest)]" : "text-[color-mix(in_oklab,var(--cream)_85%,transparent)]")}>
        {open && marker}
        <UserRound className="relative size-4" strokeWidth={1.75} />
        <span className="relative">{user ? "Profile" : "Account"}</span>
      </button>
    </nav>
  );
}
