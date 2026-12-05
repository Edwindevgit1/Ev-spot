import type { ReactNode } from "react";
import { Outlet } from "react-router";
import { useAppSelector } from "../../hooks/reduxHooks";
import { UserSidebar } from "../../modules/user";
import { cn } from "../../lib/utils";
import { DockNav } from "../common/DockNav";
import { SiteFooter } from "../common/SiteFooter";

/** Floating dock navbar and page frame. Signed-in users also get the sidebar, so content leaves room for its rail on desktop. */
export default function MainLayout({ children }: { children?: ReactNode }) {
  const hasSidebar = useAppSelector((s) => !!s.auth.user && s.auth.user.role !== "admin");
  return (
    <div className="min-h-dvh bg-bg text-ink">
      {/* Visitors get the top navbar. Signed-in users navigate with the sidebar instead. */}
      {hasSidebar ? <UserSidebar /> : <DockNav />}
      <div className={cn(hasSidebar && "md:pl-24")}>
        <main id="main" className="mx-auto max-w-5xl px-5 pb-12 pt-12 sm:pb-16 sm:pt-16">
          {children ?? <Outlet />}
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
