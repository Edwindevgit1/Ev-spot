import { Link } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

/** Placeholder landing page so the sign-up and login flow can be seen end to end. */
export default function Home() {
  const user = useAppSelector((s) => s.auth.user);
  return user ? (
    <>
      <h1 className="text-4xl">Hi {user.name}</h1>
      <p className="mt-2 text-ink-secondary">
        You are signed in as {user.email} ({user.role}
        {user.role === "owner" && user.ownerStatus === "pending" ? ", pending admin review" : ""}).
      </p>
    </>
  ) : (
    <>
      <h1 className="text-4xl">EV Spot</h1>
      <p className="mt-2 text-ink-secondary">Find a charger, book your hours.</p>
      <div className="mt-6 flex gap-3">
        <Link to={APP_ROUTES.PUBLIC.SIGNUP} className="focus-ring inline-flex h-11 items-center rounded-lg bg-ink px-5 text-sm font-medium text-bg hover:opacity-90">
          Sign up
        </Link>
        <Link to={APP_ROUTES.PUBLIC.LOGIN} className="focus-ring inline-flex h-11 items-center rounded-lg border border-input-line px-5 text-sm font-medium hover:bg-surface-hover">
          Log in
        </Link>
      </div>
    </>
  );
}
