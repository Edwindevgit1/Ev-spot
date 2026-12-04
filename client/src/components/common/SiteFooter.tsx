import { BrandLink } from "./BrandLink";

const YEAR = new Date().getFullYear();

/** Quiet page footer: a hairline above, the brand on the left and the year on the right. */
export function SiteFooter() {
  return (
    <footer className="mx-auto mt-16 flex max-w-5xl flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-6">
      <BrandLink className="-ml-1" />
      <p className="text-xs text-ink-muted">© {YEAR} EV Spot</p>
    </footer>
  );
}
