import type { Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * The existing, non-agent walk-in screens, after the assistant's walk-in flow was added (Phase 6g regression). Nothing here goes
 * through the assistant: the driver uses the map's "Walk here" button and its walk-in card, the owner the owner pages.
 * (07-booking-walkin-regression covers a walk-in from request to payment; this adds the two ways one ends without charging.)
 * Real client, API and database. Uses the second driver, who has no walk-in in progress when this starts.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ actionTimeout: 30_000 });

const S = SEED.approvedStation;
const D = SEED.secondDriver;

type WalkInRow = { id: string; status: string; active: boolean; statusNote?: string };
async function walkIns(page: Page): Promise<WalkInRow[]> {
  return (await (await page.request.get("/api/walk-ins")).json()).data.walkIns as WalkInRow[];
}
async function walletRupees(page: Page): Promise<number> {
  return (await (await page.request.get("/api/wallet")).json()).data.balancePaise / 100;
}
async function askForCharger(page: Page) {
  await openStationOnMap(page, S);
  await page.getByRole("button", { name: "Walk here" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
  await expect(page.getByText("Request sent. The station will check a charger for you.")).toBeVisible();
}

test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  for (const w of await walkIns(page).catch(() => [])) if (w.active) await page.request.post(`/api/walk-ins/${w.id}/cancel`).catch(() => undefined);
});

test("the owner declines a walk-in request with a reason: the driver sees it, nothing is charged, and they can ask again", async ({ page, browser }) => {
  await logIn(page, D);
  const walletBefore = await walletRupees(page);
  const before = (await walkIns(page)).length;
  await askForCharger(page);
  const made = (await walkIns(page)).find((w) => w.active)!;
  expect(made.status).toBe("requested");

  const context = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const owner = await context.newPage();
  try {
    await logIn(owner, SEED.owner);
    await owner.goto("/owner/walk-ins");
    // The reference is the owner's own label for it: read it from the owner's list, by the walk-in's id.
    const rows = (await (await owner.request.get("/api/owner/walk-ins")).json()).data.walkIns as { id: string; reference: string }[];
    const reference = rows.find((r) => r.id === made.id)!.reference;
    await owner.getByRole("link", { name: `View details of walk-in ${reference}` }).click();
    await owner.getByRole("button", { name: "Cancel request" }).click();
    await owner.locator("#cancel-request-reason").fill("Both chargers are out of order today.");
    const answered = owner.waitForResponse((r) => r.request().method() === "PATCH" && /\/owner\/walk-ins\/[^/]+\/reject$/.test(r.url()));
    await owner.getByRole("alertdialog").getByRole("button", { name: "Cancel request" }).click();
    expect((await answered).ok()).toBe(true);
    await expect(owner.getByText("Declined.")).toBeVisible();
  } finally {
    await context.close();
  }

  const after = await walkIns(page);
  expect(after).toHaveLength(before + 1);
  const declined = after.find((w) => w.id === made.id)!;
  expect([declined.status, declined.active]).toEqual(["rejected", false]);
  expect(declined.statusNote).toContain("Both chargers are out of order today.");
  expect(await walletRupees(page)).toBe(walletBefore);

  // The driver is free to ask again: a declined request does not block the next one.
  await page.goto("/");
  await askForCharger(page);
  expect((await walkIns(page)).filter((w) => w.active)).toHaveLength(1);
});

test("the driver cancels their own walk-in request on the map: nothing is charged, and no request is left in progress", async ({ page }) => {
  await logIn(page, D);
  // The previous test's second request may still be open: end it, then start from none.
  for (const w of await walkIns(page)) if (w.active) await page.request.post(`/api/walk-ins/${w.id}/cancel`);
  const walletBefore = await walletRupees(page);
  await page.goto("/");
  await askForCharger(page);
  const card = page.getByLabel(`Walk-in at ${S.name}`);
  await expect(card).toContainText("Waiting for the station to check a charger.", { timeout: 15_000 });
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toContainText("Cancelled. Nothing was charged.", { timeout: 15_000 });
  expect((await walkIns(page)).filter((w) => w.active)).toHaveLength(0);
  expect(await walletRupees(page)).toBe(walletBefore);
});
