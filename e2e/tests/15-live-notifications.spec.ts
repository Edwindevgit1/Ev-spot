import type { Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * Live updates: the notification service's stream (Server-Sent Events) reaches the owner's open page, so a new walk-in shows
 * up there without a reload. The page only loads its list once otherwise (and the notifications poll once a minute while
 * the stream is down), so seeing it within seconds means the stream carried it: real client, gateway, services and database.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ actionTimeout: 30_000 });

const S = SEED.approvedStation;
const D = SEED.secondDriver;

type WalkInRow = { id: string; active: boolean };
async function walkIns(page: Page): Promise<WalkInRow[]> {
  return (await (await page.request.get("/api/walk-ins")).json()).data.walkIns as WalkInRow[];
}
async function cancelOpen(page: Page) {
  for (const w of await walkIns(page).catch(() => [])) if (w.active) await page.request.post(`/api/walk-ins/${w.id}/cancel`).catch(() => undefined);
}

test("an owner's open walk-ins page shows a new walk-in at once, with its notice, without a reload", async ({ page, browser }) => {
  const context = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const owner = await context.newPage();
  try {
    await logIn(owner, SEED.owner);
    const stream = owner.waitForResponse((r) => r.url().includes("/api/user/notifications/stream"));
    await owner.goto("/owner/walk-ins");
    expect((await stream).headers()["content-type"]).toMatch(/^text\/event-stream/);
    let reloads = 0;
    owner.on("framenavigated", (f) => f === owner.mainFrame() && reloads++);

    await logIn(page, D);
    await cancelOpen(page);
    await openStationOnMap(page, S);
    await page.getByRole("button", { name: "Walk here" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
    await expect(page.getByText("Request sent. The station will check a charger for you.")).toBeVisible();
    const made = (await walkIns(page)).find((w) => w.active)!;

    const rows = (await (await owner.request.get("/api/owner/walk-ins")).json()).data.walkIns as { id: string; reference: string }[];
    const reference = rows.find((r) => r.id === made.id)!.reference;
    await expect(owner.getByRole("link", { name: `View details of walk-in ${reference}` })).toBeVisible({ timeout: 10_000 });
    expect(reloads).toBe(0);

    // The notice itself is in the owner's list too.
    const notices = (await (await owner.request.get("/api/user/notifications")).json()).data.notifications as { title: string }[];
    expect(notices.map((n) => n.title)).toContain("New walk-in");
  } finally {
    await cancelOpen(page);
    await context.close();
  }
});
