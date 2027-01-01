import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { ArrowLeft, Car, CalendarDays, ChevronRight, KeyRound, LogOut, UserRound, Wallet, Zap, Footprints } from "lucide-react";
import { PageHeading } from "../../../components/ui/page-heading";
import { Card } from "../../../components/ui/card";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { useLogout } from "../../auth/hooks/useLogout";
import { ChangePasswordCard } from "../components/ChangePasswordCard";
import { PaymentRequests } from "../components/PaymentRequests";
import { SetPasswordCard } from "../components/SetPasswordCard";
import { ROLE_LABEL } from "../constants/roles";
import { UserAvatar } from "../components/UserAvatar";
import { MyStations } from "../../station/components/MyStations";
import { MyCars } from "../../car/components/MyCars";
import { WalletCard } from "../../wallet/components/WalletCard";
import { MyBookings } from "../../booking/components/MyBookings";
import { MyWalkIns } from "../../walkin/components/MyWalkIns";

/** The profile opens on a short menu. Each entry opens its own view; the back link returns to the menu. */
export type Section = "personal" | "cars" | "wallet" | "bookings" | "walkins" | "stations" | "security";

const SECTION_TITLE: Record<Section, string> = {
  personal: "Personal information",
  cars: "My cars",
  wallet: "Wallet",
  bookings: "My bookings",
  walkins: "Walk-ins",
  stations: "My stations",
  security: "Password and security",
};

export default function Profile({ initialSection = null }: { initialSection?: Section | null }) {
  const user = useAppSelector((s) => s.auth.user);
  const logout = useLogout();
  const [section, setSection] = useState<Section | null>(initialSection);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  if (!user) return null;

  if (section === null) {
    return (
      <div className="grid max-w-xl gap-6">
        <PageHeading eyebrow="Account" title="Profile" />
        <Card className="grid gap-5">
          <div className="flex items-center gap-4">
            <UserAvatar name={user.name} className="size-14 rounded-2xl text-2xl" />
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{user.name}</p>
              <span className="mt-1 inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">{ROLE_LABEL[user.role]}</span>
            </div>
          </div>
          <nav aria-label="Profile sections" className="divide-y divide-line border-t border-line">
            <MenuRow icon={<UserRound className="size-4" />} title="Personal information" detail="Name, email and account type" onClick={() => setSection("personal")} />
            {user.role === "user" && <MenuRow icon={<Wallet className="size-4" />} title="Wallet" detail="Add money and see your payments" onClick={() => setSection("wallet")} />}
            {user.role === "user" && <MenuRow icon={<CalendarDays className="size-4" />} title="My bookings" detail="Your charging slots and their status" onClick={() => setSection("bookings")} />}
            {user.role === "user" && (
              <MenuRow icon={<Footprints className="size-4" />} title="Walk-ins" detail="Charging you asked for without a booking, and payments" onClick={() => setSection("walkins")} />
            )}
            {user.role === "user" && <MenuRow icon={<Car className="size-4" />} title="My cars" detail="Your cars and the chargers that suit them" onClick={() => setSection("cars")} />}
            {user.role === "owner" && <MenuRow icon={<Wallet className="size-4" />} title="Wallet" detail="Your earnings from bookings" onClick={() => navigate(APP_ROUTES.USER.OWNER_WALLET)} />}
            {user.role === "owner" && (
              <MenuRow
                icon={<CalendarDays className="size-4" />}
                title="Station bookings"
                detail="Confirm, start and complete bookings at your stations"
                onClick={() => navigate(APP_ROUTES.USER.OWNER_BOOKINGS, { state: { profilePath: pathname } })}
              />
            )}
            {user.role === "owner" && (
              <MenuRow icon={<Footprints className="size-4" />} title="Walk-ins" detail="Drivers who came to charge without a booking" onClick={() => navigate(APP_ROUTES.USER.OWNER_WALK_INS)} />
            )}
            {user.role === "owner" && <MenuRow icon={<Zap className="size-4" />} title="My stations" detail="Your charging stations and adding new ones" onClick={() => setSection("stations")} />}
            <MenuRow
              icon={<KeyRound className="size-4" />}
              title="Password and security"
              detail={user.hasPassword ? "Change your password" : "Set a password for this account"}
              onClick={() => setSection("security")}
            />
          </nav>
        </Card>
        <div>
          <Button variant="ghost" leftIcon={<LogOut className="size-4" />} onClick={() => setConfirmOpen(true)}>
            Log out
          </Button>
        </div>
        <LogoutDialog
          open={confirmOpen}
          busy={loggingOut}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={async () => {
            setLoggingOut(true);
            await logout();
          }}
        />
      </div>
    );
  }

  return (
    <div className="grid max-w-xl gap-6">
      <div className="grid gap-3">
        <div>
          <Button variant="ghost" size="sm" leftIcon={<ArrowLeft className="size-4" />} onClick={() => setSection(null)}>
            Back to profile
          </Button>
        </div>
        <PageHeading eyebrow="Account" title={SECTION_TITLE[section]} />
      </div>

      {section === "personal" && (
        <>
          {user.role === "owner" && user.ownerStatus === "pending" && (
            <p role="status" className="rounded-2xl border border-line bg-accent-tint p-4 text-sm text-ink-secondary">
              <span className="font-semibold text-ink">Owner account pending review.</span> An admin will review your account before you can list stations. You can use EV Spot as a driver meanwhile.
            </p>
          )}
          <Card className="grid gap-5">
            <div className="flex items-center gap-4">
              <UserAvatar name={user.name} className="size-14 rounded-2xl text-2xl" />
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold">{user.name}</p>
                <span className="mt-1 inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">{ROLE_LABEL[user.role]}</span>
              </div>
            </div>
            <dl className="divide-y divide-line border-t border-line text-sm">
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="eyebrow">Name</dt>
                <dd>{user.name}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="eyebrow">Email</dt>
                <dd className="break-all text-right">{user.email}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="eyebrow">Account type</dt>
                <dd>{ROLE_LABEL[user.role]}</dd>
              </div>
            </dl>
          </Card>
        </>
      )}

      {section === "cars" && user.role === "user" && <MyCars />}
      {section === "wallet" && user.role === "user" && <WalletCard due={(balancePaise, reload) => <PaymentRequests balancePaise={balancePaise} onSettled={reload} />} />}
      {section === "bookings" && user.role === "user" && <MyBookings />}
      {section === "walkins" && user.role === "user" && <MyWalkIns />}
      {section === "stations" && <MyStations />}
      {section === "security" && (user.hasPassword ? <ChangePasswordCard /> : <SetPasswordCard />)}
    </div>
  );
}

function MenuRow({ icon, title, detail, onClick }: { icon: React.ReactNode; title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="focus-ring flex w-full items-center gap-4 py-4 text-left hover:bg-surface-hover">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-tint text-ink-secondary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-ink-secondary">{detail}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-secondary" aria-hidden />
    </button>
  );
}

function LogoutDialog({ open, busy, onCancel, onConfirm }: { open: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  return (
    <ConfirmDialog open={open} title="Log out?" description="You will need to log in again to see your account." confirmLabel="Yes, log out" busy={busy} onCancel={onCancel} onConfirm={onConfirm} />
  );
}
