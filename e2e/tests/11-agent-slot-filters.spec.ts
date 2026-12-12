import type { Page } from "@playwright/test";
import { doubles } from "../support/agentDoubles";
import { expect, isolateFromInternet, logIn, SEED, test } from "../support/fixtures";

/*
 * Narrowing the assistant's free slots by charger and time of day, in a real browser. Real: the client, the EV Spot API and its
 * database, and the agent service (on its own throwaway database). Only the language model is scripted (it picks the station
 * search and the first slot lookup); every follow-up and question here is handled by the agent service without it. What the
 * agent actually asked EV Spot for is read from the test proxy. The seeded station has one charger, C1.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });

const S = SEED.approvedStation;
test.use({ geolocation: { latitude: S.latitude, longitude: S.longitude }, permissions: ["geolocation"], viewport: { width: 1280, height: 800 }, actionTimeout: 30_000 });

const IST_MS = 5.5 * 3_600_000;
/** A day `days` from today, as India counts days. */
const istDate = (days: number) => new Date(Date.now() + IST_MS + days * 86_400_000).toISOString().slice(0, 10);
const assistant = (page: Page) => page.getByRole("region", { name: "Charging assistant" });
const slotCards = (page: Page) => assistant(page).getByRole("region", { name: `Free slots at ${S.name}` });
const lastAsked = async () => (await doubles.slotsAsked()).at(-1)!;

async function say(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: "Message the charging assistant" });
  await box.fill(text);
  await box.press("Enter");
}

/** A new chat with the station list shown. */
async function start(page: Page) {
  await logIn(page, SEED.driver);
  await page.goto("/");
  await expect(page.getByRole("button", { name: new RegExp(`^${SEED.car.nickname}`) })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Open charging assistant" }).click();
  await assistant(page).getByRole("button", { name: "New chat" }).click();
  await doubles.model({ tool: "find_compatible_stations", args: {} }, { say: "Here's what I found for your car." });
  await say(page, "Find charging stations for my car.");
  await expect(assistant(page).getByRole("region", { name: "Suggested stations" }).last()).toContainText(S.name, { timeout: 30_000 });
}

/** Sends a message that lists slots, and waits for its card. Returns the card and each listed slot's starting hour in India. */
async function slots(page: Page, text: string) {
  const before = await slotCards(page).count();
  await say(page, text);
  await expect(slotCards(page)).toHaveCount(before + 1, { timeout: 30_000 });
  const card = slotCards(page).last();
  const starts = await card.locator("li time:first-of-type").evaluateAll((els) => els.map((e) => e.getAttribute("datetime")!));
  return { card, hours: starts.map((iso) => new Date(Date.parse(iso) + IST_MS).getUTCHours()) };
}

test.beforeAll(async () => {
  await doubles.reset();
});
test.beforeEach(async ({ context }) => {
  await isolateFromInternet(context);
});

test("charger and time filters: applied, kept by follow-ups, cleared, and not carried into a new request", async ({ page }) => {
  await start(page);

  await doubles.model({ tool: "get_booking_slots", args: { station: 1, date: "tomorrow" } }, { say: "Here you go." });
  let shown = await slots(page, "Free slots on charger 1 after 6 pm tomorrow at the first one?");
  await expect(shown.card).toContainText("starting from 6:00 pm only");
  await expect(
    assistant(page)
      .getByText(/charger C1 only, starting from 6:00 pm/)
      .last(),
  ).toBeVisible();
  expect(shown.hours.length).toBeGreaterThan(0);
  expect(shown.hours.every((h) => h >= 18)).toBe(true);
  expect(await lastAsked()).toMatchObject({ date: "tomorrow", chargerIndex: "0" });

  // A follow-up keeps the station, the charger and the time.
  shown = await slots(page, `What about ${istDate(2)}?`);
  await expect(shown.card).toContainText("starting from 6:00 pm only");
  expect(shown.hours.every((h) => h >= 18)).toBe(true);
  expect(await lastAsked()).toMatchObject({ date: istDate(2), chargerIndex: "0" });

  // Another time replaces the old one; the charger stays.
  shown = await slots(page, "before 10 am");
  await expect(shown.card).toContainText("starting before 10:00 am only");
  expect(shown.hours.every((h) => h < 10)).toBe(true);
  expect((await lastAsked()).chargerIndex).toBe("0");

  // Clearing: first the charger, then the time.
  shown = await slots(page, "all chargers");
  expect(await lastAsked()).not.toHaveProperty("chargerIndex");
  await expect(shown.card).toContainText("starting before 10:00 am only");
  shown = await slots(page, "any time");
  await expect(shown.card).not.toContainText(" only");
  expect(shown.hours.some((h) => h >= 18)).toBe(true);

  // A new request starts clean, and a follow-up to it stays clean.
  await slots(page, "on charger 1 after 6 pm");
  expect((await lastAsked()).chargerIndex).toBe("0");
  shown = await slots(page, "Show me slots tomorrow");
  expect(await lastAsked()).not.toHaveProperty("chargerIndex");
  await expect(shown.card).not.toContainText(" only");
  shown = await slots(page, `What about ${istDate(2)}?`);
  expect(await lastAsked()).not.toHaveProperty("chargerIndex");
  await expect(shown.card).not.toContainText(" only");
});

test("what can't be told is asked before any slots are read, and the answer completes it", async ({ page }) => {
  await start(page);

  async function asks(text: string, question: string) {
    const reads = (await doubles.slotsAsked()).length;
    const asked = assistant(page).getByText(question);
    const before = await asked.count();
    await say(page, text);
    // Wait for this turn's own question: the same one may already be on screen from an earlier turn.
    await expect(asked).toHaveCount(before + 1, { timeout: 30_000 });
    expect((await doubles.slotsAsked()).length).toBe(reads);
  }

  await asks("Slots after 6 tomorrow?", "Do you mean am or pm?");
  let shown = await slots(page, "pm");
  await expect(shown.card).toContainText("starting from 6:00 pm only");
  expect(shown.hours.every((h) => h >= 18)).toBe(true);

  await asks("Slots after work tomorrow?", "I can't tell what time you mean.");
  shown = await slots(page, "after 5 pm");
  await expect(shown.card).toContainText("starting from 5:00 pm only");

  await asks("Slots for C1 tomorrow?", "Do you mean a charger at the station, or your car?");
  await slots(page, "my car");
  expect(await lastAsked()).not.toHaveProperty("chargerIndex");

  await asks("Slots for C1 tomorrow?", "Do you mean a charger at the station, or your car?");
  await slots(page, "charger");
  expect((await lastAsked()).chargerIndex).toBe("0");
});
