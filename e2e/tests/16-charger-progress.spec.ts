import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, SEED, test } from "../support/fixtures";

/*
 * A walk-in measured by a charger. The test plays the charger, sending what one would through the gateway; the charging,
 * booking and user services and the web app are all real. Uses the second driver.
 */
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 30_000 });

const CHARGING_DIR = fileURLToPath(new URL("../../charging-service", import.meta.url));

/** Registers a charger the way an operator does, and returns the key it prints. */
function registerCharger(stationId: string, chargerIndex: number): string {
  const out = execFileSync("npm", ["run", "--silent", "charger", "--", "register", stationId, String(chargerIndex)], {
    cwd: CHARGING_DIR,
    env: { ...process.env, DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/evspot_charging_e2e_test" },
    encoding: "utf8",
  });
  const key = /evc_[A-Za-z0-9_-]+/.exec(out)?.[0];
  if (!key) throw new Error("No charger key was printed.");
  return key;
}

async function report(request: APIRequestContext, key: string, step: "start" | "meter" | "stop", data: object) {
  const res = await request.post(`/api/charger/${step}`, { headers: { "x-evspot-charger-key": key }, data });
  expect(res.ok(), `${step}: ${res.status()} ${await res.text()}`).toBe(true);
}

type WalkInRow = { id: string; status: string; active: boolean; stationId: string };
const walkIns = async (page: Page) => (await (await page.request.get("/api/walk-ins")).json()).data.walkIns as WalkInRow[];

test("a charger's readings show live to the driver and the owner, and its total becomes the bill", async ({ page, browser }) => {
  await logIn(page, SEED.secondDriver);
  for (const w of await walkIns(page)) if (w.active) await page.request.post(`/api/walk-ins/${w.id}/cancel`);
  let cars = (await (await page.request.get("/api/cars")).json()).data.cars as { id: string; connectorType: string }[];
  if (!cars.some((c) => c.connectorType === "CCS2")) {
    await page.request.post("/api/cars", { data: { nickname: "E2E Charger Car", registrationNumber: "KL-07-CH-1111", batteryKwh: 40, connectorType: "CCS2" } });
    cars = (await (await page.request.get("/api/cars")).json()).data.cars;
  }
  const carId = cars.find((c) => c.connectorType === "CCS2")!.id;

  const context = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const owner = await context.newPage();
  try {
    await logIn(owner, SEED.owner);
    const stations = (await (await owner.request.get("/api/stations")).json()).data.stations as { id: string; name: string }[];
    const stationId = stations.find((s) => s.name === SEED.approvedStation.name)!.id;

    const asked = await page.request.post("/api/walk-ins", { data: { stationId, carId } });
    expect(asked.ok(), await asked.text()).toBe(true);
    const id = (await walkIns(page)).find((w) => w.active)!.id;
    const accepted = await owner.request.patch(`/api/owner/walk-ins/${id}/accept`, { data: { chargerIndex: 0 } });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const started = await owner.request.patch(`/api/owner/walk-ins/${id}/start`, { data: { socCurrent: 20, socTarget: 80 } });
    expect(started.ok(), await started.text()).toBe(true);

    const key = registerCharger(stationId, 0);
    await report(page.request, key, "start", { meterWh: 100_000, socPercent: 20 });
    await report(page.request, key, "meter", { meterWh: 106_000, powerKw: 30, socPercent: 35 });

    await page.goto("/profile");
    await page.getByRole("button", { name: /^Walk-ins/ }).click();
    const driverCard = page.getByRole("region", { name: "Charger progress" });
    await expect(driverCard).toContainText("6 kWh");
    await expect(driverCard).toContainText("Battery 35%");

    await owner.goto(`/owner/walk-ins/${id}`);
    const ownerCard = owner.getByRole("region", { name: "Charger progress" });
    await expect(ownerCard).toContainText("Live from the charger");
    await expect(ownerCard).toContainText("6 kWh");

    // Both pages follow the charger, and then the bill, without being reloaded.
    await report(page.request, key, "meter", { meterWh: 110_000, powerKw: 28, socPercent: 45 });
    await expect(driverCard).toContainText("10 kWh");
    await report(page.request, key, "stop", { meterWh: 112_500, socPercent: 51 });

    await expect(owner.getByText(/was asked to pay/)).toContainText("12.5 kWh", { timeout: 20_000 });
    const after = (await (await owner.request.get(`/api/owner/walk-ins/${id}`)).json()).data.walkIn as { status: string; payment: { consumedKwh: number; consumedPaise: number } };
    expect(after.status).toBe("awaiting_payment");
    expect(after.payment.consumedKwh).toBe(12.5);
    expect(after.payment.consumedPaise).toBe(12.5 * SEED.approvedStation.tariffRupees * 100);
    await expect(page.getByRole("button", { name: /^Pay/ })).toBeVisible({ timeout: 20_000 });

    const paid = await page.request.post(`/api/walk-ins/${id}/pay`, { data: {} });
    expect(paid.ok(), await paid.text()).toBe(true);
  } finally {
    await context.close();
  }
});
