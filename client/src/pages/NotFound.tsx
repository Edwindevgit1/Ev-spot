import { Link } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";

export default function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg p-6 text-center text-ink">
      <div>
        <h1 className="text-4xl">Page not found</h1>
        <p className="mt-2 text-ink-secondary">That page doesn't exist.</p>
        <Link to={APP_ROUTES.PUBLIC.HOME} className="focus-ring mt-6 inline-flex h-11 items-center rounded-lg bg-ink px-5 text-sm font-medium text-bg hover:opacity-90">
          Back home
        </Link>
      </div>
    </div>
  );
}
