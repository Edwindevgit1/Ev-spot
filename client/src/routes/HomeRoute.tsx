import { lazy, Suspense } from "react";
import MainLayout from "../components/layouts/MainLayout";
import { useAppSelector } from "../hooks/reduxHooks";
import Home from "../modules/home/pages/Home";

// The map library (MapLibre) only loads for signed-in users.
const MapHome = lazy(() => import("../modules/map").then((m) => ({ default: m.MapHome })));

/** "/": the map for signed-in users, the marketing landing page for visitors. */
export default function HomeRoute() {
  const user = useAppSelector((s) => s.auth.user);
  if (user) {
    return (
      <Suspense fallback={<div className="h-dvh bg-bg" />}>
        <MapHome />
      </Suspense>
    );
  }
  return (
    <MainLayout>
      <Home />
    </MainLayout>
  );
}
