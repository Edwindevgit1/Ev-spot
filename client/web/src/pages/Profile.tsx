import { useAppSelector } from "../hooks/reduxHooks";

const ROLE_LABEL = { user: "Driver", owner: "Station owner", admin: "Admin" } as const;

export default function Profile() {
  const user = useAppSelector((s) => s.auth.user);
  if (!user) return null;
  return (
    <div className="grid max-w-xl gap-5">
      <h1 className="text-3xl">Profile</h1>
      {user.role === "owner" && user.ownerStatus === "pending" && (
        <p role="status" className="rounded-xl border border-line bg-surface-raised p-4 text-sm text-ink-secondary">
          <span className="font-medium text-ink">Owner account pending review.</span> An admin will review your account before you can list stations. You can use EV Spot as a driver meanwhile.
        </p>
      )}
      <dl className="divide-y divide-line rounded-xl border border-line bg-surface text-sm">
        <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-secondary">Name</dt><dd>{user.name}</dd></div>
        <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-secondary">Email</dt><dd className="break-all">{user.email}</dd></div>
        <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-secondary">Account type</dt><dd>{ROLE_LABEL[user.role]}</dd></div>
      </dl>
    </div>
  );
}
