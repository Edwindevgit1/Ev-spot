import { Link } from "react-router";
import { buttonVariants } from "../components/ui/button-variants";
import { PageHeading } from "../components/ui/page-heading";
import { APP_ROUTES } from "../constants/appRoutes";

export default function NotFound() {
  return (
    <div className="theme-forest relative grid min-h-dvh place-items-center overflow-hidden bg-bg px-6 py-12 text-center text-ink">
      <div className="grain fixed inset-0" aria-hidden />
      <div className="relative grid justify-items-center gap-8">
        <p className="display text-[clamp(6rem,24vw,14rem)] text-primary" aria-hidden>
          404
        </p>
        <PageHeading title="Page not found" description="That page doesn't exist." className="justify-items-center" />
        <Link to={APP_ROUTES.PUBLIC.HOME} className={buttonVariants({ variant: "primary" })}>
          Back home
        </Link>
      </div>
    </div>
  );
}
