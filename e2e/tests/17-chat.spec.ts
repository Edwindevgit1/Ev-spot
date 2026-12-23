import type { Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * Messages between a driver and a station owner about a walk-in: the chat service, with the booking service saying whose
 * walk-in it is and the notification service telling the owner. Real client, gateway, services and database. The owner's
 * page is open while the driver writes, so seeing the message there without a reload means the live stream carried it.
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

test("a driver messages the station from their walk-in, and the owner reads and answers while both pages stay open", async ({ page, browser }) => {
  const context = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const owner = await context.newPage();
  try {
    await logIn(page, D);
    await cancelOpen(page);
    await openStationOnMap(page, S);
    await page.getByRole("button", { name: "Walk here" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
    await page.getByLabel(`Walk-in at ${S.name}`).getByRole("link", { name: "Message station" }).click();
    await expect(page.getByRole("region", { name: `Conversation with ${S.name}` })).toBeVisible();

    // The owner waits on their own Messages page.
    await logIn(owner, SEED.owner);
    await owner.goto("/messages");
    await expect(owner.getByText("No messages yet.")).toBeVisible();

    await page.getByRole("textbox", { name: "Message" }).fill("I am at the gate. Which charger should I use?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("list", { name: "Messages" })).toContainText("I am at the gate.");

    // The owner is told, and the conversation is there when they look.
    const notices = async () => ((await (await owner.request.get("/api/user/notifications")).json()).data.notifications as { title: string }[]).map((n) => n.title);
    await expect.poll(notices).toContain("New message");
    await owner.reload();
    // The stream starts with the first conversation opened.
    const stream = owner.waitForResponse((r) => r.url().includes("/api/chat/stream"));
    await owner
      .getByRole("list", { name: "Conversations" })
      .getByRole("link", { name: /I am at the gate/ })
      .click();
    expect((await stream).headers()["content-type"]).toMatch(/^text\/event-stream/);
    await expect(owner.getByRole("list", { name: "Messages" })).toContainText("Which charger should I use?");
    await owner.evaluate(() => document.body.setAttribute("data-not-reloaded", "yes"));

    await owner.getByRole("textbox", { name: "Message" }).fill("Charger 1, on the left.");
    await owner.getByRole("textbox", { name: "Message" }).press("Enter");
    await expect(page.getByRole("list", { name: "Messages" })).toContainText("Charger 1, on the left.", { timeout: 10_000 });

    await page.getByRole("textbox", { name: "Message" }).fill("Thank you!");
    await page.getByRole("textbox", { name: "Message" }).press("Enter");
    await expect(owner.getByRole("list", { name: "Messages" })).toContainText("Thank you!", { timeout: 10_000 });
    await expect(owner.locator("body")).toHaveAttribute("data-not-reloaded", "yes");

    // Once the walk-in is over, the messages stay and no more can be sent.
    await cancelOpen(page);
    await page.reload();
    await expect(page.getByText(/This walk-in is over/)).toBeVisible();
    await expect(page.getByRole("list", { name: "Messages" })).toContainText("Charger 1, on the left.");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  } finally {
    await cancelOpen(page);
    await context.close();
  }
});
