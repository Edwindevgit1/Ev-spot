import type { Browser, Page } from "@playwright/test";
import { doubles } from "../support/agentDoubles";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test, TEST_DAY } from "../support/fixtures";

/*
 * Booking through the charging assistant (Phase 5), in a real browser, end to end. Real: the client, the EV Spot API and its
 * database, and the agent service (unchanged, on its own throwaway database). Replaced (agent-service/src/test/e2e_doubles.py):
 * the language model, scripted per step, and, where a test says so, one booking answer that is lost or delayed on its way back
 * from EV Spot to the agent. Nothing here uses a real language model.
 *
 * Every booking is made by the card's Approve button: chat text never books. Each test uses its own hour on the test day, after the
 * 10:00 slot the charging journey (04) uses.
 */
// Long journeys (sign-in, the map, several agent turns, review, approval, checking): each step has its own bounded wait.
test.describe.configure({ mode: "serial", timeout: 240_000 });

const S = SEED.approvedStation;
const FEE = 30;
const rupees = (n: number) => `₹${n.toFixed(2)}`;
// actionTimeout: a click on something that is not there fails in 30 s instead of waiting for the whole test.
test.use({ geolocation: { latitude: S.latitude, longitude: S.longitude }, permissions: ["geolocation"], viewport: { width: 1280, height: 800 }, actionTimeout: 30_000 });

/* ---------------- helpers ---------------- */

const assistant = (page: Page) => page.getByRole("region", { name: "Charging assistant" });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message the charging assistant" });
const requestCard = (page: Page) =>
  assistant(page)
    .getByRole("region", { name: `Booking request: ${S.name}` })
    .last();
/** The card's current view (review, processing, succeeded, ...), from its data-view attribute. */
const view = (page: Page) => requestCard(page).locator("[data-view]");

async function openMap(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Map" }).first()).toBeVisible({ timeout: 30_000 });
  // The car chip shows once the driver's car has loaded: the assistant needs it.
  await expect(page.getByRole("button", { name: new RegExp(`^${SEED.car.nickname}`) })).toBeVisible({ timeout: 30_000 });
}
async function openAssistant(page: Page) {
  await page.getByRole("button", { name: "Open charging assistant" }).click();
  await expect(assistant(page)).toBeVisible();
}
async function ask(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}
async function newChat(page: Page) {
  await assistant(page).getByRole("button", { name: "New chat" }).click();
}

/** Asks for stations, then the test day's free slots at the first one: the real agent calls the real EV Spot API for both. */
async function findSlots(page: Page) {
  await doubles.model({ tool: "find_compatible_stations", args: {} }, { say: "Here's what I found for your car." });
  await ask(page, "Find charging stations for my car.");
  await expect(assistant(page).getByRole("region", { name: "Suggested stations" }).last()).toContainText(S.name, { timeout: 30_000 });
  await doubles.model({ tool: "get_booking_slots", args: { station: 1, date: TEST_DAY } }, { say: "Here you go." });
  await ask(page, `What slots are free on ${TEST_DAY} at the first one?`);
  await expect(
    assistant(page)
      .getByRole("region", { name: `Free slots at ${S.name}` })
      .last(),
  ).toBeVisible({ timeout: 30_000 });
}

/** Picks a slot on the latest slots card, checks the battery levels, and asks for a booking request to review. */
async function proposeSlot(page: Page, hour: string, soc: { current?: string; target?: string } = {}) {
  const slots = assistant(page)
    .getByRole("region", { name: `Free slots at ${S.name}` })
    .last();
  await slots.getByRole("button", { name: new RegExp(`^Request ${hour} – `, "i") }).click();
  const form = slots.getByRole("form");
  await expect(form.getByLabel("Battery now (%)")).toHaveValue("20");
  await expect(form.getByLabel("Charge to (%)")).toHaveValue("80");
  if (soc.current) await form.getByLabel("Battery now (%)").fill(soc.current);
  if (soc.target) await form.getByLabel("Charge to (%)").fill(soc.target);
  await form.getByRole("button", { name: "Review booking" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
}

/** The driver's bookings, read from the real API: how many hold this slot on the test day. */
async function bookingsAt(page: Page, istHour: number): Promise<{ id: string; status: string; reference: string }[]> {
  const res = await page.request.get("/api/bookings");
  const list = ((await res.json()).data.bookings ?? []) as { id: string; status: string; reference: string; startsAt: string; stationName: string }[];
  const startsAt = new Date(`${TEST_DAY}T${String(istHour).padStart(2, "0")}:00:00+05:30`).getTime();
  return list.filter((b) => b.stationName === S.name && new Date(b.startsAt).getTime() === startsAt);
}
async function walletRupees(page: Page): Promise<number> {
  const res = await page.request.get("/api/wallet");
  return (await res.json()).data.balancePaise / 100;
}

/** A signed-in page for another account, in its own browser context (its own cookies). */
async function signedIn(browser: Browser, account: { email: string; password: string }) {
  const context = await browser.newContext({ geolocation: { latitude: S.latitude, longitude: S.longitude }, permissions: ["geolocation"], timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const page = await context.newPage();
  await logIn(page, account);
  return { page, close: () => context.close() };
}

/* ---------------- the journeys ---------------- */

test("1-6, 12. stations, slots, battery levels, review, Approve once: one pending booking, the fee taken once, the map and My bookings updated", async ({ page }) => {
  await logIn(page, SEED.driver);
  const before = await walletRupees(page);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);

  // 1-2. stations near the driver for the selected car, then the charger's availability and tomorrow's free slots.
  await findSlots(page);
  await doubles.model({ tool: "get_charger_availability", args: { stations: [1] } }, { say: "Here you go." });
  await ask(page, "Is the first one free right now?");
  await expect(assistant(page).getByRole("region", { name: "Charger records" }).last()).toContainText(S.name, { timeout: 30_000 });

  // 3-4. a slot, the battery levels (shown, 20 and 80), and the request to review: nothing is booked or paid yet.
  await proposeSlot(page, "12:00 pm");
  const card = requestCard(page);
  await expect(card).toContainText("20% → 80%");
  await expect(card).toContainText("24 kWh"); // 40 kWh × 60%
  await expect(card).toContainText(`${rupees(24 * S.tariffRupees)} at ${rupees(S.tariffRupees)}/kWh, paid after charging`);
  await expect(card).toContainText(`${rupees(FEE)}, taken from your wallet when you approve`);
  await expect(card).toContainText("it is not confirmed yet");
  await expect(card).toContainText(/Approve within [0-4]:\d\d/);
  expect(await bookingsAt(page, 12)).toHaveLength(0);
  expect(await walletRupees(page)).toBe(before);

  // Typing "yes" in the chat does not book: the agent answers with fixed wording and the request still waits for the button.
  await ask(page, "yes");
  await expect(assistant(page).getByText("Use Approve or Reject on the booking card.").last()).toBeVisible({ timeout: 30_000 });
  await expect(view(page)).toHaveAttribute("data-view", "review");
  expect(await doubles.bookingsPosted()).toBe(posted);

  // 5-6. Approve (clicked twice): exactly one POST /bookings reaches EV Spot, one booking, pending, and ₹30 taken once.
  const approve = card.getByRole("button", { name: "Approve" });
  await approve.click();
  await approve.click({ force: true, timeout: 1_000 }).catch(() => undefined);
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });
  await expect(card).toContainText(/Request sent \(BKG-[A-Z0-9-]+\)\. The station has not confirmed yet\. ₹30 was taken from your wallet\./);
  expect(await doubles.bookingsPosted()).toBe(posted + 1);
  const made = await bookingsAt(page, 12);
  expect(made.map((b) => b.status)).toEqual(["pending"]);
  expect(await walletRupees(page)).toBe(before - FEE);

  // 12. the map's booking card now shows the new pending booking, and the card's link opens My bookings.
  await expect(page.getByLabel(`Booking at ${S.name}`)).toContainText("Waiting for the station to confirm your slot.", { timeout: 15_000 });
  await card.getByRole("link", { name: "My bookings" }).click();
  await expect(page).toHaveURL(/\/profile\/bookings$/);
  await expect(page.getByText(made[0]!.reference)).toBeVisible();
});

test("the owner confirms that booking in the real owner pages, and the driver's list shows it confirmed", async ({ page, browser }) => {
  const owner = await signedIn(browser, SEED.owner);
  try {
    await logIn(page, SEED.driver);
    const [booking] = await bookingsAt(page, 12);
    await owner.page.goto("/owner/bookings");
    await owner.page.getByRole("link", { name: `View details of booking ${booking!.reference}` }).click();
    await owner.page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(owner.page.getByText("Booking confirmed.")).toBeVisible();
  } finally {
    await owner.close();
  }
  expect((await bookingsAt(page, 12)).map((b) => b.status)).toEqual(["confirmed"]);
  await page.goto("/profile/bookings");
  await expect(page.getByRole("listitem").filter({ hasText: (await bookingsAt(page, 12))[0]!.reference })).toContainText("Confirmed");
});

test("7. Reject: the request is turned down, nothing is booked and nothing is charged", async ({ page }) => {
  await logIn(page, SEED.driver);
  const before = await walletRupees(page);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findSlots(page);
  await proposeSlot(page, "1:00 pm");
  await requestCard(page).getByRole("button", { name: "Reject" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "rejected");
  await expect(requestCard(page)).toContainText("You rejected this request. Nothing was booked.");
  await expect(requestCard(page).getByRole("button", { name: "Approve" })).toHaveCount(0);
  expect(await doubles.bookingsPosted()).toBe(posted);
  expect(await bookingsAt(page, 13)).toHaveLength(0);
  expect(await walletRupees(page)).toBe(before);
});

test("8. the slot is taken by another driver (through the existing booking dialog) before Approve: nothing is sent, nothing charged", async ({ page, browser }) => {
  await logIn(page, SEED.driver);
  const before = await walletRupees(page);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findSlots(page);
  await proposeSlot(page, "2:00 pm");

  // Another driver books 14:00 with the map's own booking dialog, unchanged by the assistant.
  const other = await signedIn(browser, SEED.secondDriver);
  try {
    await openStationOnMap(other.page, S);
    await other.page.getByRole("button", { name: "Book a slot" }).click();
    const dialog = other.page.getByRole("dialog", { name: S.name });
    await dialog.locator("#booking-soc-current").fill("20");
    await dialog.locator("#booking-soc-target").fill("80");
    await dialog.locator("#booking-date").fill(TEST_DAY);
    await dialog.getByRole("radio", { name: "14:00 – 15:00" }).click();
    await dialog.getByRole("button", { name: "Request 14:00 – 15:00" }).click();
    await other.page.getByRole("alertdialog").getByRole("button", { name: "Pay and request" }).click();
    await expect(other.page.getByText(/Slot requested/)).toBeVisible();
  } finally {
    await other.close();
  }

  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "slot_taken", { timeout: 30_000 });
  await expect(requestCard(page)).toContainText("That slot was taken. Nothing was charged.");
  expect(await doubles.bookingsPosted()).toBe(posted); // stopped by the agent's recheck, before POST /bookings
  expect(await bookingsAt(page, 14)).toHaveLength(0);
  expect(await walletRupees(page)).toBe(before);
});

test("9a. the quote changes before Approve (the car's battery is edited): nothing is sent; Review again shows the new figures", async ({ page }) => {
  await logIn(page, SEED.driver);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findSlots(page);
  await proposeSlot(page, "3:00 pm");
  await expect(requestCard(page)).toContainText("24 kWh");

  // The driver changes the car's battery size in My cars (another tab): EV Spot's estimate for the same request changes.
  const cars = await page.context().newPage();
  const setBattery = async (kwh: string) => {
    await cars.goto("/profile/cars");
    await cars.getByRole("button", { name: "Edit" }).first().click();
    await cars.locator("#car-battery").fill(kwh);
    await cars.getByRole("button", { name: "Save car" }).click();
    await expect(cars.getByText(`${kwh} kWh battery`)).toBeVisible();
  };
  try {
    await setBattery("50");
    await requestCard(page).getByRole("button", { name: "Approve" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "details_changed", { timeout: 30_000 });
    expect(await doubles.bookingsPosted()).toBe(posted);
    expect(await bookingsAt(page, 15)).toHaveLength(0);

    await requestCard(page).getByRole("button", { name: "Review again" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("30 kWh"); // 50 kWh × 60%
    await requestCard(page).getByRole("button", { name: "Reject" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "rejected");
  } finally {
    await setBattery(String(SEED.car.batteryKwh));
    await cars.close();
  }
  expect(await doubles.bookingsPosted()).toBe(posted);
});

test("9b. a wallet that can't pay the ₹30 fee: the request says so, Approve is refused before anything is sent, and links to the wallet", async ({ browser }) => {
  const poor = await signedIn(browser, SEED.emptyWalletDriver);
  const page = poor.page;
  try {
    const posted = await doubles.bookingsPosted();
    await openMap(page);
    await openAssistant(page);
    await findSlots(page);
    // 12:00 is the first driver's booking now, so it is no longer offered: 18:00 is free.
    await proposeSlot(page, "6:00 pm");
    await expect(requestCard(page)).toContainText("₹0.00 (not enough for the fee)");
    await requestCard(page).getByRole("button", { name: "Approve" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "insufficient_balance", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("Nothing was booked.");
    await expect(requestCard(page).getByRole("link", { name: "Add money to your wallet" })).toHaveAttribute("href", "/profile/wallet");
    expect(await doubles.bookingsPosted()).toBe(posted);
    expect(await bookingsAt(page, 18)).toHaveLength(0);
  } finally {
    await poor.close();
  }
});

test("10. the booking's answer is lost after EV Spot made it: 'checking', then found by its key; one booking, the fee taken once", async ({ page }) => {
  await logIn(page, SEED.driver);
  const before = await walletRupees(page);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findSlots(page);
  await proposeSlot(page, "4:00 pm");

  await doubles.loseNextBookingAnswer();
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  // Never shown as a failure while unknown; then reading the conversation finds the booking EV Spot made, by its key.
  await expect(view(page)).toHaveAttribute("data-view", /unknown|succeeded/, { timeout: 30_000 });
  await expect(requestCard(page)).not.toContainText(/Nothing was booked|did not go through/);
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 60_000 });
  await expect(requestCard(page)).toContainText(/Request sent \(BKG-/);
  expect(await doubles.bookingsPosted()).toBe(posted + 1); // reconciled from GET /bookings, never sent again
  expect((await bookingsAt(page, 16)).map((b) => b.status)).toEqual(["pending"]);
  expect(await walletRupees(page)).toBe(before - FEE);
});

test("11. reload the page and switch conversations while the booking is being sent: it finishes once, and the card follows it", async ({ page }) => {
  await logIn(page, SEED.driver);
  const before = await walletRupees(page);
  const posted = await doubles.bookingsPosted();
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findSlots(page);
  await proposeSlot(page, "5:00 pm");

  // EV Spot's answer is held for a while: the agent keeps waiting for it whatever the browser does.
  await doubles.holdNextBookingAnswer(8_000);
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "processing");
  // The card says so before the request has left the browser, and a reload would then take it back. So: once EV Spot has it.
  await expect.poll(() => doubles.bookingsPosted(), { timeout: 5_000 }).toBe(posted + 1);

  // Reload: the request is still being sent; the card shows that, with Approve off, and is never sent again.
  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", /processing|succeeded/, { timeout: 30_000 });
  if ((await view(page).getAttribute("data-view")) === "processing") await expect(requestCard(page).getByRole("button", { name: "Approve" })).toBeDisabled();

  // Switch to another conversation and back while it finishes.
  await newChat(page);
  await expect(requestCard(page)).toHaveCount(0);
  await assistant(page).getByRole("button", { name: "Chat history" }).click();
  // Newest first: the conversation with the request in it is the latest one.
  await assistant(page)
    .getByRole("list", { name: "Your chats" })
    .getByRole("button", { name: /Find charging stations for my car/ })
    .first()
    .click();
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 60_000 });

  expect(await doubles.bookingsPosted()).toBe(posted + 1);
  expect((await bookingsAt(page, 17)).map((b) => b.status)).toEqual(["pending"]);
  expect(await walletRupees(page)).toBe(before - FEE);
});
