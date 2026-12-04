import { BadgeCheck, ChartNoAxesColumn, CircleDollarSign, Users } from "lucide-react";
import { Card, CardIcon } from "../../components/ui/card";
import { PageHeading } from "../../components/ui/page-heading";
import { useAppSelector } from "../../hooks/reduxHooks";

const AREAS = [
  { Icon: BadgeCheck, title: "Approvals" },
  { Icon: Users, title: "Users" },
  { Icon: CircleDollarSign, title: "Pricing" },
  { Icon: ChartNoAxesColumn, title: "Revenue" },
] as const;

/** Placeholder dashboard so the admin sign-in can be seen end to end. */
export default function AdminDashboard() {
  const user = useAppSelector((s) => s.auth.user);
  return (
    <div className="grid gap-10">
      <PageHeading
        eyebrow="Admin"
        title="Admin dashboard"
        description={`Signed in as ${user?.name} (${user?.email}). Approvals, users, pricing and revenue will live here.`}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {AREAS.map(({ Icon, title }) => (
          <Card key={title}>
            <CardIcon>
              <Icon className="size-5" />
            </CardIcon>
            <h2 className="text-lg">{title}</h2>
            <p className="mt-1 text-sm text-ink-muted">Coming soon</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
