import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Wordmark } from "../../../components/common/Wordmark";

interface AuthLayoutProps {
  children: ReactNode;
  notice?: string | null;
  /** Short bold line under the wordmark, such as the screen's purpose ("Sign in", "Admin portal"). */
  label?: string;
}

/**
 * Frame for every sign-in style screen (login, sign-up, verification, admin login).
 * A deep green canvas with a faint grain, the wordmark, and the card.
 * The .theme-forest scope restyles the card, inputs and buttons inside it, so they need no changes.
 */
export default function AuthLayout({ children, notice, label }: AuthLayoutProps) {
  return (
    <div className="theme-forest relative flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-5 text-ink">
      <div className="grain fixed inset-0 z-0" aria-hidden />
      <main id="main" className="auth-compact relative z-10 w-full max-w-sm">
        <Wordmark label={label} size="sm" className="mb-4" />
        {notice && (
          <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-line bg-surface-raised p-3 text-sm text-ink-secondary">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {notice}
          </p>
        )}
        {children}
      </main>
    </div>
  );
}
