import { Outlet } from "react-router";
import { DockNav } from "../common/DockNav";
import { SiteFooter } from "../common/SiteFooter";

/** Floating dock navbar and page frame for the signed-in and public pages. */
export default function MainLayout() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <DockNav />
      <main id="main" className="mx-auto max-w-5xl px-5 pb-12 pt-28 sm:pb-16 sm:pt-32">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
