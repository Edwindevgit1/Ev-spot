import { CalendarClock, MapPin, Zap } from "lucide-react";
import { Link } from "react-router";
import { Wordmark } from "../components/common/Wordmark";
import { buttonVariants } from "../components/ui/button-variants";
import { Card, CardIcon } from "../components/ui/card";
import { PageHeading } from "../components/ui/page-heading";
import { StatusBadge } from "../components/ui/status-badge";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

const STEPS = [
  { Icon: MapPin, title: "Find a charger", text: "Browse chargers near you." },
  { Icon: Zap, title: "Check availability", text: "See what is available, busy or offline before you set off." },
  { Icon: CalendarClock, title: "Book your hours", text: "Reserve a slot so the charger is ready when you arrive." },
] as const;

/** Landing page for visitors, and a short account summary for signed-in users. */
export default function Home() {
  const user = useAppSelector((s) => s.auth.user);

  if (user) {
    return (
      <div className="grid gap-8">
        <PageHeading
          eyebrow="Welcome"
          title={`Hi ${user.name}`}
          description={
            <>
              You are signed in as {user.email} ({user.role}
              {user.role === "owner" && user.ownerStatus === "pending" ? ", pending admin review" : ""}).
            </>
          }
        />
        {user.role !== "admin" && (
          <div>
            <Link to={APP_ROUTES.USER.PROFILE} className={buttonVariants({ variant: "primary" })}>
              View profile
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-16">
      {/* Hero: the one focal moment. A forest panel with grain, the wordmark and two actions. */}
      <section className="theme-forest relative overflow-hidden rounded-[2rem] bg-bg px-6 py-14 text-ink shadow-[var(--shadow-elevated)] sm:px-12 sm:py-20">
        <div className="grain absolute inset-0" aria-hidden />
        <div className="pointer-events-none absolute -right-24 -top-24 size-[28rem] rounded-full border border-primary/15" aria-hidden />
        <div className="pointer-events-none absolute -right-8 -top-8 size-[18rem] rounded-full border border-primary/10" aria-hidden />
        <div className="relative grid gap-8">
          <Wordmark size="xl" className="text-left" />
          <p className="max-w-md text-lg text-ink-secondary">Find a charger, book your hours.</p>
          <div className="flex flex-wrap gap-3">
            <Link to={APP_ROUTES.PUBLIC.SIGNUP} className={buttonVariants({ variant: "primary", size: "lg" })}>
              Sign up
            </Link>
            <Link to={APP_ROUTES.PUBLIC.LOGIN} className={buttonVariants({ variant: "outline", size: "lg" })}>
              Log in
            </Link>
          </div>
        </div>
      </section>

      <section className="grid gap-6" aria-labelledby="how-it-works">
        <div className="grid gap-2">
          <p className="eyebrow">How it works</p>
          <h2 id="how-it-works" className="text-2xl sm:text-3xl">Three steps from the road to the plug</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {STEPS.map(({ Icon, title, text }) => (
            <Card key={title}>
              <CardIcon>
                <Icon className="size-5" />
              </CardIcon>
              <h3 className="text-lg">{title}</h3>
              <p className="mt-1.5 text-sm text-ink-secondary">{text}</p>
            </Card>
          ))}
        </div>
      </section>

      <Card tone="tint" className="flex flex-wrap items-center justify-between gap-4">
        <div className="grid gap-1">
          <p className="eyebrow">Charger status</p>
          <p className="text-sm text-ink-secondary">Every charger shows its status in words and an icon, never colour alone.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status="available" />
          <StatusBadge status="busy" />
          <StatusBadge status="offline" />
        </div>
      </Card>
    </div>
  );
}
