import { useAppSelector } from "../../hooks/reduxHooks";

/** Placeholder dashboard so the admin sign-in can be seen end to end. */
export default function AdminDashboard() {
  const user = useAppSelector((s) => s.auth.user);
  return (
    <>
      <h1 className="text-4xl">Admin dashboard</h1>
      <p className="mt-2 text-ink-secondary">
        Signed in as {user?.name} ({user?.email}). Approvals, users, pricing and revenue will live here.
      </p>
    </>
  );
}
