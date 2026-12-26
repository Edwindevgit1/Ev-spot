import { AnimatePresence, motion, useMotionValue, useSpring, useTransform, type MotionValue } from "framer-motion";
import { Bell, CalendarDays, Receipt, Map, Menu, MessageCircle, Star, Wallet, Monitor, Moon, Sun, UserRound, X, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { cn } from "../../../lib/utils";
import { ThemeToggle } from "../../../theme/ThemeToggle";
import { useTheme, type ThemeChoice } from "../../../theme/ThemeContext";
import { useNotifications } from "../../notification/hooks/useNotifications";
import { usePendingBookingCount } from "../../booking/hooks/usePendingBookingCount";
import { usePendingWalkInCount } from "../../walkin/hooks/usePendingWalkInCount";
import { useUnreadMessageCount } from "../../chat/hooks/useUnreadMessageCount";
import { useNeedsPlan } from "../../subscription/hooks/useNeedsPlan";

const SPRING = { mass: 0.1, stiffness: 150, damping: 12 };
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sage)]";
const THEME_CYCLE: ThemeChoice[] = ["light", "dark", "system"];
const THEME_ICON = { light: Sun, dark: Moon, system: Monitor } as const;
const THEME_LABEL = { light: "Light", dark: "Dark", system: "System" } as const;

const ITEMS: { to: string; label: string; Icon: LucideIcon; end?: boolean }[] = [
  { to: APP_ROUTES.PUBLIC.HOME, label: "Map", Icon: Map, end: true },
  { to: APP_ROUTES.USER.MESSAGES, label: "Messages", Icon: MessageCircle },
  { to: APP_ROUTES.USER.NOTIFICATIONS, label: "Notifications", Icon: Bell },
  { to: APP_ROUTES.USER.PROFILE, label: "Profile", Icon: UserRound },
];
/** Drivers keep a list of the stations they saved. Shown right after the map. */
const FAVORITES_ITEM: (typeof ITEMS)[number] = { to: APP_ROUTES.USER.FAVORITES, label: "Favorites", Icon: Star };
/** Drivers add money to their wallet and see their payments here. */
const WALLET_ITEM: (typeof ITEMS)[number] = { to: APP_ROUTES.USER.WALLET, label: "Wallet", Icon: Wallet };
/** Station owners also manage the bookings at their stations. */
const OWNER_ITEMS: (typeof ITEMS)[number][] = [
  { to: APP_ROUTES.USER.OWNER_BOOKINGS, label: "Bookings", Icon: CalendarDays },
  { to: APP_ROUTES.USER.OWNER_WALK_INS, label: "Walk-ins", Icon: Zap },
  { to: APP_ROUTES.USER.OWNER_WALLET, label: "Wallet", Icon: Wallet },
  { to: APP_ROUTES.USER.OWNER_SUBSCRIPTION, label: "Subscription", Icon: Receipt },
];

/**
 * Sidebar for signed-in users, in the same design as the top dock: a forest pill with round cream
 * icons that magnify towards the pointer, a label tooltip, and a sage active marker.
 * Desktop: a vertical dock on the left edge. Mobile: a menu button that opens a forest drawer.
 */
export function UserSidebar() {
  const isOwner = useAppSelector((s) => s.auth.user?.role === "owner");
  const isDriver = useAppSelector((s) => s.auth.user?.role === "user");
  // An owner's profile has its own address (see ProfileRoute).
  const ownerItems = [...ITEMS.slice(0, 3), ...OWNER_ITEMS, { ...ITEMS[3]!, to: APP_ROUTES.USER.OWNER_PROFILE }];
  const items = isOwner ? ownerItems : isDriver ? [ITEMS[0]!, FAVORITES_ITEM, WALLET_ITEM, ...ITEMS.slice(1)] : ITEMS;
  const [drawer, setDrawer] = useState(false);
  const mouseY = useMotionValue(Infinity);
  const { pathname } = useLocation();
  const { unreadCount } = useNotifications();
  /** Owners see how many bookings are waiting for their answer on the Bookings item. */
  const pendingBookings = usePendingBookingCount(isOwner);
  /** Walk-ins waiting for the owner to reserve a charger or decline them. */
  const pendingWalkIns = usePendingWalkInCount(isOwner);
  /** Messages from the other side of a booking or walk-in that have not been read. */
  const unreadMessages = useUnreadMessageCount(isOwner || isDriver);
  /** A dot on Subscription while an owner has no live plan. */
  const needsPlan = useNeedsPlan(isOwner);
  const { theme, setTheme } = useTheme();
  const ThemeIcon = THEME_ICON[theme];
  const nextTheme = THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length]!;

  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  /** The count shown on a menu item: unread notifications, or the pending bookings / walk-ins for the owner's items. */
  const badgeFor = (to: string): number => {
    if (to === APP_ROUTES.USER.NOTIFICATIONS) return unreadCount;
    if (to === APP_ROUTES.USER.MESSAGES) return unreadMessages;
    if (to === APP_ROUTES.USER.OWNER_BOOKINGS) return pendingBookings;
    if (to === APP_ROUTES.USER.OWNER_WALK_INS) return pendingWalkIns;
    return 0;
  };

  const dotFor = (to: string) => needsPlan && to === APP_ROUTES.USER.OWNER_SUBSCRIPTION;
  const nameFor = (to: string, label: string) => (dotFor(to) ? `${label}, no active plan` : label);

  return (
    <>
      {/* Desktop: vertical dock */}
      <nav
        aria-label="Account"
        onMouseMove={(e) => mouseY.set(e.clientY)}
        onMouseLeave={() => mouseY.set(Infinity)}
        className="dock-bar fixed left-4 top-1/2 z-40 hidden w-16 -translate-y-1/2 flex-col items-start gap-4 px-3 py-4 md:flex"
      >
        {items.map(({ to, label, Icon, end }) => (
          <NavLink key={to} to={to} end={end} aria-label={nameFor(to, label)} className={cn("rounded-full", ring)}>
            {({ isActive }) => (
              <Bubble mouseY={mouseY} active={isActive} label={label} badge={badgeFor(to)} dot={dotFor(to)}>
                <Icon className="size-full" strokeWidth={1.75} />
              </Bubble>
            )}
          </NavLink>
        ))}
        <button type="button" aria-label={`Theme: ${THEME_LABEL[theme]}. Switch to ${THEME_LABEL[nextTheme]}`} onClick={() => setTheme(nextTheme)} className={cn("rounded-full", ring)}>
          <Bubble mouseY={mouseY} label={`Theme: ${THEME_LABEL[theme]}`}>
            <ThemeIcon className="size-full" strokeWidth={1.75} />
          </Bubble>
        </button>
      </nav>

      {/* Mobile: menu button + drawer */}
      <button
        type="button"
        aria-label="Open menu"
        aria-expanded={drawer}
        onClick={() => setDrawer(true)}
        className={cn("dock-bar fixed left-3 top-3 z-40 grid size-11 place-items-center text-[var(--cream)] md:hidden", ring)}
      >
        <Menu className="size-5" />
        {(unreadCount > 0 || unreadMessages > 0 || pendingBookings > 0 || pendingWalkIns > 0 || needsPlan) && (
          <span className="absolute right-2 top-2 size-2.5 rounded-full bg-[var(--earth)] ring-2 ring-[var(--forest)]" aria-hidden />
        )}
      </button>
      <AnimatePresence>
        {drawer && (
          <>
            <motion.div className="fixed inset-0 z-[60] bg-black/40 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)} aria-hidden />
            <motion.aside
              role="dialog"
              aria-label="Menu"
              className="fixed inset-y-3 left-3 z-[61] w-64 rounded-3xl border border-[color-mix(in_oklab,var(--cream)_15%,transparent)] bg-[var(--forest)] p-3 text-[var(--cream)] shadow-[0_20px_50px_-15px_rgb(1_71_46/0.6)] md:hidden"
              initial={{ x: "-110%" }}
              animate={{ x: 0 }}
              exit={{ x: "-110%" }}
              transition={{ type: "tween", duration: 0.2 }}
            >
              <div className="mb-3 flex items-center justify-between px-2 pt-1">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-80">Menu</p>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setDrawer(false)}
                  className={cn("grid size-9 place-items-center rounded-full hover:bg-[color-mix(in_oklab,var(--cream)_15%,transparent)]", ring)}
                >
                  <X className="size-4" />
                </button>
              </div>
              <nav aria-label="Account" className="grid gap-1.5">
                {items.map(({ to, label, Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    aria-label={dotFor(to) ? nameFor(to, label) : undefined}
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
                    {dotFor(to) && <span data-testid="plan-dot" className="ml-auto size-2.5 rounded-full bg-[var(--earth)]" aria-hidden />}
                    {badgeFor(to) > 0 && (
                      <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-[var(--earth)] px-1 text-[10px] leading-5 text-[var(--cream)]">
                        {badgeFor(to) > 9 ? "9+" : badgeFor(to)}
                      </span>
                    )}
                  </NavLink>
                ))}
                <div className="flex h-12 items-center justify-between rounded-full px-4">
                  <span className="text-[11px] font-bold uppercase tracking-[0.18em]">Theme</span>
                  <ThemeToggle />
                </div>
              </nav>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

/** Round icon that grows from 40px to 64px as the pointer comes within 150px (vertical version of the top dock). */
function Bubble({ mouseY, active, label, badge = 0, dot, children }: { mouseY: MotionValue<number>; active?: boolean; label: string; badge?: number; dot?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState(false);
  const distance = useTransform(mouseY, (y) => {
    const b = ref.current?.getBoundingClientRect() ?? { y: 0, height: 0 };
    return y - b.y - b.height / 2;
  });
  const size = useSpring(useTransform(distance, [-150, 0, 150], [40, 64, 40]), SPRING);
  const iconSize = useSpring(useTransform(distance, [-150, 0, 150], [20, 30, 20]), SPRING);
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
      <AnimatePresence>
        {tip && (
          <motion.div
            initial={{ opacity: 0, x: -8, y: "-50%" }}
            animate={{ opacity: 1, x: 0, y: "-50%" }}
            exit={{ opacity: 0, x: -2, y: "-50%" }}
            className="pointer-events-none absolute left-full top-1/2 z-10 ml-3 w-fit whitespace-pre rounded-full bg-[var(--cream)] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--forest)] shadow-md"
          >
            {label}
          </motion.div>
        )}
      </AnimatePresence>
      <motion.div style={{ width: iconSize, height: iconSize }} className="flex items-center justify-center">
        {children}
      </motion.div>
      {dot && <span data-testid="plan-dot" className="absolute right-0 top-0 z-10 size-3 rounded-full bg-[var(--earth)] ring-2 ring-[var(--forest)]" aria-hidden />}
      {badge > 0 && (
        <span
          className="absolute -right-1 -top-1 z-10 grid min-w-5 place-items-center rounded-full bg-[var(--earth)] px-1 text-[10px] font-bold leading-5 text-[var(--cream)] ring-2 ring-[var(--forest)]"
          aria-hidden
        >
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </motion.div>
  );
}
