import { ThemeToggle } from "../../theme/ThemeToggle";
import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

/** Page frame around the EasyUI Login card. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <header className="flex items-center justify-between px-5 py-4">
        <span className="flex min-h-11 items-center gap-2 font-medium tracking-tight">
          <ShieldCheck className="size-5" aria-hidden /> EV Spot Admin
        </span>
        <ThemeToggle />
      </header>
      <main id="main" className="grid flex-1 place-items-start px-4 pb-12 pt-4 sm:place-items-center sm:pt-0">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
