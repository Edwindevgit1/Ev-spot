import { Card } from "../../../../components/ui/card";

const Bar = ({ className = "" }: { className?: string }) => <span className={`block animate-pulse rounded-md bg-surface-hover ${className}`} />;

/** The dashboard's shape while the first read is in flight. */
export function DashboardSkeleton() {
  return (
    <div className="grid gap-10" aria-busy="true" aria-label="Loading the dashboard">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} className="!p-5">
            <Bar className="h-9 w-40" />
            <Bar className="mt-6 h-7 w-28" />
            <Bar className="mt-3 h-3 w-48" />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          <Card key={i} className="grid gap-4">
            <Bar className="h-5 w-40" />
            <Bar className="h-48 w-full" />
          </Card>
        ))}
      </div>
    </div>
  );
}
