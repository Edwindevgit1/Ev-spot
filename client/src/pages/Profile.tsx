import { PageHeading } from "../components/ui/page-heading";
import { Card } from "../components/ui/card";
import { LogOut } from "lucide-react";
import { Button } from "../components/ui/button";
import { useAppSelector } from "../hooks/reduxHooks";
import { ChangePasswordCard } from "../components/common/ChangePasswordCard";
import { SetPasswordCard } from "../components/common/SetPasswordCard";
import { useLogout } from "../hooks/useLogout";

const ROLE_LABEL = { user: "Driver", owner: "Station owner", admin: "Admin" } as const;

export default function Profile() {
  const user = useAppSelector((s) => s.auth.user);
  const logout = useLogout();
  if (!user) return null;
  return (
    <div className="grid max-w-xl gap-6">
      <PageHeading eyebrow="Account" title="Profile" />
      {user.role === "owner" && user.ownerStatus === "pending" && (
        <p role="status" className="rounded-2xl border border-line bg-accent-tint p-4 text-sm text-ink-secondary">
          <span className="font-semibold text-ink">Owner account pending review.</span> An admin will review your account before you can list stations. You can use EV Spot as a driver meanwhile.
        </p>
      )}
      <Card className="grid gap-5">
        <div className="flex items-center gap-4">
          <span className="display grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-2xl text-on-primary" aria-hidden>
            {user.name.trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold">{user.name}</p>
            <span className="mt-1 inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">
              {ROLE_LABEL[user.role]}
            </span>
          </div>
        </div>
        <dl className="divide-y divide-line border-t border-line text-sm">
          <div className="flex items-center justify-between gap-3 py-3"><dt className="eyebrow">Name</dt><dd>{user.name}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="eyebrow">Email</dt><dd className="break-all text-right">{user.email}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="eyebrow">Account type</dt><dd>{ROLE_LABEL[user.role]}</dd></div>
        </dl>
      </Card>
      {user.hasPassword ? <ChangePasswordCard /> : <SetPasswordCard />}
      <div>
        <Button variant="ghost" leftIcon={<LogOut className="size-4" />} onClick={logout}>
          Log out
        </Button>
      </div>
    </div>
  );
}
