import { describe, expect, it } from "vitest";

/* Phase 7d: each role's screens reach only that role's endpoints and controls. UI visibility is not authorization (the server checks every request), but a driver or owner screen must never even contain an admin control, and the admin page must sit behind the admin guard. */
const files = import.meta.glob(
  [
    "../booking/components/{MyBookings,BookingMapCard}.tsx",
    "../booking/pages/OwnerBookingDetail.tsx",
    "../walkin/components/{MyWalkIns,WalkInCard}.tsx",
    "../walkin/pages/OwnerWalkInDetail.tsx",
    "../map/pages/MapHome.tsx",
    "./components/{DriverPayment,EnergyCorrection}.tsx",
    "./hooks/useEnergyPay.ts",
    "./services/payment.service.ts",
    "../admin/pages/PaymentsAttention.tsx",
    "../../routes/AppRoutes.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;
/** The source of a file, by its path under src/. */
const src = (p: string): string => {
  const hit = Object.entries(files).find(
    ([k]) => k.endsWith(p.replace(/^modules\//, "").replace(/^pages\//, "pages/")) || k.replace(/^(\.\.\/)+/, "").replace(/^\.\//, "payment/") === p.replace(/^modules\//, ""),
  );
  if (!hit) throw new Error(`not loaded: ${p}`);
  return hit[1];
};

describe("role separation (Phase 7d)", () => {
  const driverScreens = [
    "modules/booking/components/MyBookings.tsx",
    "modules/walkin/components/MyWalkIns.tsx",
    "modules/walkin/components/WalkInCard.tsx",
    "modules/booking/components/BookingMapCard.tsx",
    "modules/payment/components/DriverPayment.tsx",
    "modules/payment/hooks/useEnergyPay.ts",
    "modules/map/pages/MapHome.tsx",
  ];
  const ownerScreens = ["modules/booking/pages/OwnerBookingDetail.tsx", "modules/walkin/pages/OwnerWalkInDetail.tsx", "modules/payment/components/EnergyCorrection.tsx"];

  it.each(driverScreens)("driver screen %s has no owner correction or admin write-off controls", (f) => {
    const s = src(f);
    expect(s).not.toMatch(/EnergyCorrection|previewCorrection|sendCorrection|writeOffPayment|PaymentsAttention|PAYMENTS_ATTENTION|ADMIN\./);
    expect(s).not.toMatch(/write.?off\s*\(/i);
  });

  it.each(ownerScreens)("owner screen %s has no admin endpoint or write-off control", (f) => {
    const s = src(f);
    expect(s).not.toMatch(/writeOffPayment|PAYMENTS_ATTENTION|API_ROUTES\.ADMIN|getPaymentsNeedingAttention/);
  });

  it("the driver pay hook and panel carry no correction or admin calls, and the admin page no driver pay or owner correction", () => {
    expect(src("modules/admin/pages/PaymentsAttention.tsx")).not.toMatch(/payBooking|payWalkIn|sendCorrection|previewCorrection/);
  });

  it("the admin payments page is routed only inside the admin guard", () => {
    const routes = src("routes/AppRoutes.tsx");
    const guard = routes.indexOf("<AdminRoute />");
    const page = routes.indexOf("<PaymentsAttention />");
    expect(guard).toBeGreaterThan(-1);
    expect(page).toBeGreaterThan(guard);
    expect(routes.slice(0, guard)).not.toMatch(/PaymentsAttention \/>/);
  });

  it("the correction controls are rendered only from the server's correction info, which only owner endpoints return", () => {
    const comp = src("modules/payment/components/EnergyCorrection.tsx");
    expect(comp).toMatch(/info\.canCorrect/);
    expect(src("modules/payment/services/payment.service.ts")).toMatch(/ownerBookingCorrection|ownerWalkInCorrection/);
  });
});
