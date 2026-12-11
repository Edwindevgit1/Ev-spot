import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * Phase 7d: the payment screens, end to end, in the real client, API and database. Three journeys, all with a walk-in:
 *   1. the driver pays the energy (charging info with its source label, the exact amount, one payment);
 *   2. the owner corrects the energy (the server prices it first), the driver, still looking at the old amount, is told it
 *      changed and charged nothing, then pays the new amount;
 *   3. an admin writes a stuck payment off (confirmation, reason), and the driver is not charged.
 * The second driver is used; their active walk-in is ended after each test.
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 30_000 });

const S = SEED.approvedStation;
const D = SEED.secondDriver;
const RATE = S.tariffRupees; // ₹ per kWh

type WalkInRow = { id: string; status: string; active: boolean };
const walkIns = async (page: Page): Promise<WalkInRow[]> => (await (await page.request.get("/api/walk-ins")).json()).data.walkIns;
const walletRupees = async (page: Page): Promise<number> => (await (await page.request.get("/api/wallet")).json()).data.balancePaise / 100;
const rupees = (n: number) => `₹${n.toFixed(2)}`;

async function ownerPage(browser: Browser): Promise<{ context: BrowserContext; owner: Page }> {
  const context = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const owner = await context.newPage();
  await logIn(owner, SEED.owner);
  return { context, owner };
}

/** The driver asks for a charger; the owner reserves, starts and finishes it with `kwh` delivered. Leaves the owner on the walk-in's page. */
async function awaitingPayment(driver: Page, owner: Page, kwh: number): Promise<void> {
  await openStationOnMap(driver, S);
  await driver.getByRole("button", { name: "Walk here" }).click();
  await driver.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
  await expect(driver.getByText("Request sent. The station will check a charger for you.")).toBeVisible();

  await owner.goto("/owner/walk-ins");
  await owner
    .getByRole("link", { name: /View details of walk-in/ })
    .first()
    .click();
  await owner.getByRole("button", { name: "Reserve a charger" }).click();
  await owner.locator("#accept-charger").selectOption({ index: 1 });
  await owner.getByRole("alertdialog").getByRole("button", { name: "Reserve charger" }).click();
  await owner.locator("#soc-now").fill("20");
  await owner.locator("#soc-target").fill("60");
  await owner.getByRole("button", { name: "Review and start charging" }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Start charging session" }).click();
  await owner.getByRole("button", { name: "Complete charging session" }).click();
  const complete = owner.getByRole("alertdialog");
  await complete.locator("#consumed-kwh").fill(String(kwh));
  await complete.getByRole("button", { name: "Complete and request payment" }).click();
  await expect(owner.getByText(/asked to pay/)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  for (const w of await walkIns(page).catch(() => [])) if (w.active && w.status !== "awaiting_payment") await page.request.post(`/api/walk-ins/${w.id}/cancel`).catch(() => undefined);
});

test("driver payment: charging info with its source, the exact amount due, one payment, and the wallet moves once", async ({ page, browser }) => {
  const KWH = 10;
  await logIn(page, D);
  const before = await walletRupees(page);
  const { context, owner } = await ownerPage(browser);
  try {
    await awaitingPayment(page, owner, KWH);
  } finally {
    await context.close();
  }
  expect(await walletRupees(page)).toBe(before); // nothing is taken until the driver pays

  await page.goto("/");
  const card = page.getByLabel(/^Walk-in at/); // another card (a booking from an earlier test) may be on the map too
  const panel = card.getByTestId("charging-info");
  await expect(panel).toContainText("Charging finished");
  await expect(panel).toContainText(`Energy delivered: ${KWH} kWh`);
  await expect(panel).toContainText("Entered by the owner");
  await expect(panel).toContainText("Reported by the station; entered by the owner");
  await expect(panel).toContainText("Start 20%, target 60%");
  await expect(panel).toContainText(/no live charger data/i);
  await expect(card.getByTestId("driver-payment")).toHaveAttribute("data-payment-status", "unpaid");

  const pay = page.getByRole("button", { name: `Pay ${rupees(KWH * RATE)}` });
  const sent = page.waitForRequest((r) => r.method() === "POST" && /\/walk-ins\/[^/]+\/pay$/.test(r.url()));
  await pay.click();
  // The amount sent is the amount shown.
  expect((await sent).postDataJSON()).toEqual({ expectedAmountPaise: KWH * RATE * 100 });
  await expect(pay).toHaveCount(0, { timeout: 30_000 });
  expect(await walletRupees(page)).toBe(before - KWH * RATE);
  expect((await walkIns(page)).some((w) => w.status === "completed")).toBe(true);
});

test("owner correction: the server prices it first; a driver on the old amount is told, charged nothing, then pays the new amount", async ({ page, browser }) => {
  await logIn(page, D);
  const before = await walletRupees(page);
  const { context, owner } = await ownerPage(browser);
  try {
    await awaitingPayment(page, owner, 10);
    await page.goto("/");
    const oldAmount = page.getByRole("button", { name: `Pay ${rupees(10 * RATE)}` });
    await expect(oldAmount).toBeVisible();
    // Hold the driver on the old amount: their walk-in list is answered from before the correction until they press Pay.
    const stale = await page.request.get("/api/walk-ins");
    await page.route("**/api/walk-ins", (route) => (route.request().method() === "GET" ? route.fulfill({ response: stale }) : route.continue()));

    // The owner corrects 10 kWh to 12 kWh.
    await expect(owner.getByTestId("energy-correction")).toContainText("Corrected 0 of 3 times");
    await owner.getByRole("button", { name: "Correct energy" }).click();
    await owner.getByLabel("Energy delivered in kWh").fill("12");
    await owner.getByLabel("Reason for the correction").fill("Meter was read wrongly");
    const confirm = owner.getByRole("alertdialog").getByRole("button", { name: "Correct energy" });
    await expect(confirm).toBeDisabled(); // the new amount has not been shown yet
    await owner.getByRole("button", { name: "Show new amount" }).click();
    await expect(owner.getByTestId("correction-preview")).toContainText(`After the correction: 12 kWh = ${rupees(12 * RATE)}`);
    await confirm.click();
    await expect(owner.getByRole("list", { name: "Correction history" })).toContainText("You corrected the energy");
    await expect(owner.getByTestId("energy-correction")).toContainText("Corrected 1 of 3 times");
    await expect(owner.getByRole("list", { name: "Correction history" })).toContainText("Reason: Meter was read wrongly");
    await expect(owner.getByRole("list", { name: "Correction history" })).toContainText(`${rupees(10 * RATE)} → ${rupees(12 * RATE)}`);
  } finally {
    await context.close();
  }

  // The driver is still looking at the old amount: paying it takes nothing and explains the change.
  await page.unroute("**/api/walk-ins");
  await page.getByRole("button", { name: `Pay ${rupees(10 * RATE)}` }).click();
  await expect(page.getByText(/the amount has changed/)).toBeVisible();
  expect(await walletRupees(page)).toBe(before);
  const newPay = page.getByRole("button", { name: `Pay ${rupees(12 * RATE)}` });
  await expect(newPay).toBeVisible();

  const sent = page.waitForRequest((r) => r.method() === "POST" && /\/walk-ins\/[^/]+\/pay$/.test(r.url()));
  await newPay.click();
  expect((await sent).postDataJSON()).toEqual({ expectedAmountPaise: 12 * RATE * 100 });
  await expect(newPay).toHaveCount(0, { timeout: 30_000 });
  expect(await walletRupees(page)).toBe(before - 12 * RATE);
});

test("admin write-off: the stuck payment is listed, closed only after a confirmation and a reason, and the driver is not charged", async ({ page, browser }) => {
  await logIn(page, D);
  const before = await walletRupees(page);
  const { context, owner } = await ownerPage(browser);
  try {
    await awaitingPayment(page, owner, 10);
  } finally {
    await context.close();
  }

  const adminContext = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(adminContext);
  const admin = await adminContext.newPage();
  try {
    await logIn(admin, SEED.admin, { admin: true });
    await admin.goto("/admin/payments");
    const row = admin.getByTestId("attention-item").filter({ hasText: D.name }).first();
    await expect(row).toContainText("Walk-in");
    await expect(row).toContainText(S.name);
    await expect(row).toContainText(`${rupees(10 * RATE)} due`);
    await expect(row).toContainText("Unpaid");

    await row.getByRole("button", { name: "Write off" }).click();
    const dialog = admin.getByRole("alertdialog");
    await expect(dialog).toContainText("without charging them");
    const confirm = dialog.getByRole("button", { name: "Write off" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Reason for the write-off").fill("too short");
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Reason for the write-off").fill("Driver could not pay; confirmed by phone");
    const answered = admin.waitForResponse((r) => r.request().method() === "PATCH" && /\/admin\/walk-ins\/[^/]+\/write-off$/.test(r.url()));
    await confirm.click();
    expect((await answered).ok()).toBe(true);
    await expect(admin.getByText("Payment written off. The driver was not charged.")).toBeVisible();
    await expect(admin.getByTestId("attention-item").filter({ hasText: D.name })).toHaveCount(0);
  } finally {
    await adminContext.close();
  }

  // The driver sees the payment closed, with no Pay, and the wallet is untouched.
  await page.goto("/profile");
  await page.getByRole("button", { name: /Walk-ins/ }).click();
  await expect(page.getByTestId("driver-payment").first()).toContainText(/closed by EV Spot support/i);
  await expect(page.getByRole("button", { name: /^Pay ₹/ })).toHaveCount(0);
  expect(await walletRupees(page)).toBe(before);
  expect((await walkIns(page)).some((w) => w.status === "written_off")).toBe(true);
});

test("role separation: a driver and an owner cannot reach the admin payment list, and a driver cannot use the owner's correction", async ({ page, browser }) => {
  await logIn(page, D);
  expect((await page.request.get("/api/admin/payments/attention")).status()).toBe(403);
  await page.goto("/admin/payments");
  await expect(page).not.toHaveURL(/\/admin\/payments$/);
  const { context, owner } = await ownerPage(browser);
  try {
    expect((await owner.request.get("/api/admin/payments/attention")).status()).toBe(403);
    await owner.goto("/admin/payments");
    await expect(owner).not.toHaveURL(/\/admin\/payments$/);
  } finally {
    await context.close();
  }
  expect((await page.request.get("/api/owner/walk-ins/000000000000000000000000/energy-correction/preview?consumedKwh=5")).status()).toBe(403);
});
