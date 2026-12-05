import { useState } from "react";
import { PageHeading } from "../../../components/ui/page-heading";
import { Card } from "../../../components/ui/card";
import { LogOut } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { ChangePasswordCard } from "../components/ChangePasswordCard";
import { SetPasswordCard } from "../components/SetPasswordCard";
import { ROLE_LABEL } from "../constants/roles";
import { UserAvatar } from "../components/UserAvatar";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { useLogout } from "../../../hooks/useLogout";


export default function Profile() {
  const user = useAppSelector((s) => s.auth.user);
  const logout = useLogout();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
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
          <UserAvatar name={user.name} className="size-14 rounded-2xl text-2xl" />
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
        <Button variant="ghost" leftIcon={<LogOut className="size-4" />} onClick={() => setConfirmOpen(true)}>
          Log out
        </Button>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Log out?"
        description="You will need to log in again to see your account."
        confirmLabel="Yes, log out"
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
