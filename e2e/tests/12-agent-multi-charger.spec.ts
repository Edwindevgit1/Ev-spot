import type { Page } from "@playwright/test";
import { doubles } from "../support/agentDoubles";
import { expect, isolateFromInternet, logIn, SEED, TEST_DAY, test } from "../support/fixtures";

/*
 * The assistant at a station with several chargers, in a real browser. Real: the client, the EV Spot API and its database,
 * and the agent service; only the language model is scripted. The seeded station has one charger, so this spec adds a
 * station the way the app does (the owner lists it, an admin approves it): CCS2, Type 2 and CCS2. The driver's car is CCS2,
 * so slots are listed for C1 and C3 and there is no C2 to choose. The database is reset at the start of every run.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });

const HUB = { name: "E2E Thrissur Duo Hub", address: "Swaraj Round, Thrissur, Kerala", latitude: 10.5276, longitude: 76.2144 };
const WHICH_C = "Do you mean a charger at the station, or your car?";
test.use({ geolocation: { latitude: HUB.latitude, longitude: HUB.longitude }, permissions: ["geolocation"], viewport: { width: 1280, height: 800 }, actionTimeout: 30_000 });

const assistant = (page: Page) => page.getByRole("region", { name: "Charging assistant" });
const slotCards = (page: Page) => assistant(page).getByRole("region", { name: `Free slots at ${HUB.name}` });
const lastAsked = async () => (await doubles.slotsAsked()).at(-1)!;

async function say(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: "Message the charging assistant" });
  await box.fill(text);
  await box.press("Enter");
}

/** Sends a message and waits for the next copy of the reply it should get: the same words may already be on screen. */
async function expectReply(page: Page, text: string, reply: string) {
  const shown = assistant(page).getByText(reply);
  const before = await shown.count();
  await say(page, text);
  await expect(shown).toHaveCount(before + 1, { timeout: 30_000 });
}

/** Sends a message that lists slots, and returns its card with the chargers (C1, C3...) it lists. */
async function slots(page: Page, text: string) {
  const before = await slotCards(page).count();
  await say(page, text);
  await expect(slotCards(page)).toHaveCount(before + 1, { timeout: 30_000 });
  const card = slotCards(page).last();
  const names = await card.getByRole("list", { name: /^Free slots for / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!));
  return { card, chargers: names.map((n) => n.slice(n.lastIndexOf("-") + 1)) };
}

/** A new chat with the station list, then the test day's slots at the new station. */
async function listSlots(page: Page) {
  await logIn(page, SEED.driver);
  await page.goto("/");
  await expect(page.getByRole("button", { name: new RegExp(`^${SEED.car.nickname}`) })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Open charging assistant" }).click();
  await assistant(page).getByRole("button", { name: "New chat" }).click();
  await doubles.model({ tool: "find_compatible_stations", args: {} }, { say: "Here's what I found for your car." });
  await say(page, "Find charging stations for my car.");
  await expect(assistant(page).getByRole("region", { name: "Suggested stations" }).last()).toContainText(HUB.name, { timeout: 30_000 });
  await doubles.model({ tool: "get_booking_slots", args: { station: 1, date: TEST_DAY } }, { say: "Here you go." });
  return slots(page, `What slots are free on ${TEST_DAY} at the first one?`);
}

test.beforeAll(async ({ browser }) => {
  await doubles.reset();
  const as = async (account: { email: string; password: string }, admin = false) => {
    const context = await browser.newContext();
    await isolateFromInternet(context);
    const page = await context.newPage();
    await logIn(page, account, { admin });
    return { request: page.request, close: () => context.close() };
  };
  const owner = await as(SEED.owner);
  const made = await owner.request.post("/api/stations", {
    data: {
      ...HUB,
      providerType: "station_owner",
      connectors: [
        { type: "CCS2", powerKw: 50 },
        { type: "Type 2", powerKw: 22 },
        { type: "CCS2", powerKw: 30 },
      ],
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = ((await made.json()) as { data: { station: { id: string } } }).data.station;
  await owner.close();
  const admin = await as(SEED.admin, true);
  // The API takes a request for the admin's only when it says so, as the admin pages do.
  const approved = await admin.request.patch(`/api/admin/stations/${id}/review`, { data: { decision: "approved" }, headers: { "x-session-role": "admin" } });
  expect(approved.status(), await approved.text()).toBe(200);
  await admin.close();
});
test.beforeEach(async ({ context }) => {
  await isolateFromInternet(context);
});

test("each charger can be chosen; one that isn't listed is asked about, and the answer can come a message later", async ({ page }) => {
  expect((await listSlots(page)).chargers).toEqual(["C1", "C3"]);

  expect((await slots(page, "What about C3?")).chargers).toEqual(["C3"]);
  expect((await lastAsked()).chargerIndex).toBe("2");
  // The list shown now holds C3 only: C1 is still known to be at this station.
  expect((await slots(page, "What about C1?")).chargers).toEqual(["C1"]);
  expect((await lastAsked()).chargerIndex).toBe("0");
  expect((await slots(page, "all chargers")).chargers).toEqual(["C1", "C3"]);

  // There is no C2 to choose here, so "C2" may be a car: nothing is read until the driver says.
  const reads = (await doubles.slotsAsked()).length;
  await expectReply(page, "What about C2?", WHICH_C);
  await expectReply(page, "Can I pay with UPI?", "doesn't take UPI or cards");
  expect((await doubles.slotsAsked()).length).toBe(reads);
  expect((await slots(page, "my car")).chargers).toEqual(["C1", "C3"]);
  expect(await lastAsked()).not.toHaveProperty("chargerIndex");

  // A time asked about stays open through small talk too.
  await expectReply(page, "What about after 6?", "Do you mean am or pm?");
  await doubles.model({ say: "You're welcome!" });
  await expectReply(page, "Thanks!", "You're welcome!");
  const evening = await slots(page, "pm");
  await expect(evening.card).toContainText("starting from 6:00 pm only");
  expect(evening.chargers).toEqual(["C1", "C3"]);
});

test("a slot picked on the second CCS2 charger is reviewed for that charger; rejecting it books nothing", async ({ page }) => {
  const posted = await doubles.bookingsPosted();
  const { card } = await listSlots(page);
  await card
    .getByRole("button", { name: /^Request .* on .*-C3$/ })
    .first()
    .click();
  const form = card.getByRole("form");
  await form.getByRole("button", { name: "Review booking" }).click();
  const request = assistant(page).getByRole("region", { name: `Booking request: ${HUB.name}` });
  await expect(request.locator("[data-view]")).toHaveAttribute("data-view", "review", { timeout: 30_000 });
  await expect(request).toContainText(/-C3 · CCS2 · 30 kW/);
  await request.getByRole("button", { name: "Reject" }).click();
  await expect(request).toContainText("You rejected this request. Nothing was booked.");
  expect(await doubles.bookingsPosted()).toBe(posted);
});
