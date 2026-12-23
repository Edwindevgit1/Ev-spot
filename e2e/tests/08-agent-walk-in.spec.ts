import type { Browser, Page } from "@playwright/test";
import { doubles } from "../support/agentDoubles";
import { expect, isolateFromInternet, logIn, SEED, test } from "../support/fixtures";

/*
 * A walk-in request through the charging assistant (Phase 6g), in a real browser, end to end. Real: the client, the EV Spot API
 * and its database, and the agent service (unchanged, on its own throwaway database). Replaced (agent-service/src/test/
 * e2e_doubles.py): the language model, scripted per step (this is NOT a real-model evaluation: the model only picks the station
 * search; everything after that is the real agent service and the real EV Spot), and, where a test says so, one walk-in answer
 * that is lost or delayed on its way back from EV Spot to the agent, or time passing for the agent's open requests.
 *
 * Every walk-in request is sent by the card's Approve button: chat text never sends, rejects or cancels one. The owner's
 * acceptance is a separate step in the real owner pages. A driver may have one walk-in in progress at a time, so every test ends
 * with none (the afterEach below clears whatever a failing test left, so one failure does not cascade).
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });

const S = SEED.approvedStation;
const D = SEED.driver;
test.use({ geolocation: { latitude: S.latitude, longitude: S.longitude }, permissions: ["geolocation"], viewport: { width: 1280, height: 800 }, actionTimeout: 30_000 });

/* ---------------- helpers ---------------- */

type WalkInRow = { id: string; status: string; active: boolean; stationName: string; carLabel: string };

const assistant = (page: Page) => page.getByRole("region", { name: "Charging assistant" });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message the charging assistant" });
const requestCard = (page: Page) =>
  assistant(page)
    .getByRole("region", { name: `Walk-in request: ${S.name}` })
    .last();
const view = (page: Page) => requestCard(page).locator("[data-view]");
const mapWalkInCard = (page: Page) => page.getByLabel(`Walk-in at ${S.name}`);

async function openMap(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Map" }).first()).toBeVisible({ timeout: 30_000 });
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

/** The driver's walk-ins, read from the real API. */
async function walkIns(page: Page): Promise<WalkInRow[]> {
  return (await (await page.request.get("/api/walk-ins")).json()).data.walkIns as WalkInRow[];
}
async function walletRupees(page: Page): Promise<number> {
  return (await (await page.request.get("/api/wallet")).json()).data.balancePaise / 100;
}

/** Asks for stations near the driver: the real agent calls the real EV Spot API; only the model's choice of tool is scripted. */
async function findStation(page: Page) {
  await doubles.model({ tool: "find_compatible_stations", args: {} }, { say: "Here's what I found for your car." });
  await ask(page, "Find charging stations for my car.");
  await expect(assistant(page).getByRole("region", { name: "Suggested stations" }).last()).toContainText(S.name, { timeout: 30_000 });
}
const reviewButton = (page: Page) =>
  assistant(page)
    .getByRole("region", { name: "Suggested stations" })
    .last()
    .getByRole("button", { name: `Review a walk-in request for ${S.name}` });

/** Finds the station and asks for the walk-in request to review: nothing is sent to the station yet. */
async function reviewWalkIn(page: Page) {
  await findStation(page);
  await reviewButton(page).click();
  await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
}

/** A fresh chat with a request in review: the usual start of a journey. */
async function startReview(page: Page) {
  await logIn(page, D);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);
}

/** A signed-in page for another account, in its own browser context (its own cookies). */
async function signedIn(browser: Browser, account: { email: string; password: string }) {
  const context = await browser.newContext({ geolocation: { latitude: S.latitude, longitude: S.longitude }, permissions: ["geolocation"], timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(context);
  const page = await context.newPage();
  await logIn(page, account);
  return { page, close: () => context.close() };
}

/** The owner reserves the station's one charger for the driver's request, in the real owner pages (acceptance is the owner's own step). */
async function ownerReservesCharger(browser: Browser, walkInId: string) {
  const owner = await signedIn(browser, SEED.owner);
  try {
    await owner.page.goto("/owner/walk-ins");
    // The reference is the owner's own label for it: read it from the owner's list, by the walk-in's id.
    const rows = (await (await owner.page.request.get("/api/owner/walk-ins")).json()).data.walkIns as { id: string; reference: string }[];
    const link = owner.page.getByRole("link", { name: `View details of walk-in ${rows.find((r) => r.id === walkInId)!.reference}` });
    await link.click();
    await owner.page.getByRole("button", { name: "Reserve a charger" }).click();
    await owner.page.locator("#accept-charger").selectOption({ index: 1 }); // the station's one CCS2 charger
    // Wait for the owner's accept call itself to be answered: closing the owner's browser earlier could cut it off.
    const accepted = owner.page.waitForResponse((r) => r.request().method() === "PATCH" && /\/owner\/walk-ins\/[^/]+\/accept$/.test(r.url()));
    await owner.page.getByRole("alertdialog").getByRole("button", { name: "Reserve charger" }).click();
    expect((await accepted).ok()).toBe(true);
  } finally {
    await owner.close();
  }
}

/** Test cleanup only (not an assertion): ends any walk-in left in progress, through the real API, so one failure does not cascade. */
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  for (const w of await walkIns(page).catch(() => [])) if (w.active) await page.request.post(`/api/walk-ins/${w.id}/cancel`).catch(() => undefined);
});

/* ---------------- the journeys ---------------- */

test("1. find a station, review: the card shows the right station, car, connector, price and recorded chargers, and nothing is sent", async ({ page }) => {
  await logIn(page, D);
  const walletBefore = await walletRupees(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await findStation(page);

  // The station card offers it; nothing happens until the driver presses Review.
  await expect(reviewButton(page)).toBeEnabled();
  expect(await doubles.walkInsPosted()).toBe(posted);

  await reviewButton(page).click();
  await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
  const card = requestCard(page);
  await expect(card).toContainText(S.name);
  await expect(card).toContainText(SEED.car.nickname); // the driver's selected car, by the server's label
  await expect(card).toContainText(SEED.car.connectorType); // its connector
  await expect(card).toContainText(`₹${S.tariffRupees.toFixed(2)}/kWh`);
  await expect(card).toContainText("Owner reports");
  await expect(card).toContainText(/1 charger of 1/);
  await expect(card.getByRole("list", { name: "Chargers that fit your car" })).toContainText(SEED.car.connectorType);
  await expect(card).toContainText(/Records checked .* IST/);
  // The lifecycle, in the agent service's own words: a request is sent, the owner decides, nothing is charged now, it is not live data.
  await expect(card).toContainText("Approving sends a walk-in request to the station. Nothing is charged now.");
  await expect(card).toContainText("The station owner picks a charger and starts the session, and you pay the exact energy after charging.");
  await expect(card).toContainText("It is not confirmed until the owner accepts.");
  await expect(card).toContainText("not a live reading from the charger");
  await expect(card).toContainText(/Approve within [0-5]:\d\d/);
  // A walk-in has no booking fee, wallet check, slot or charger pick.
  await expect(card).not.toContainText(/wallet|booking fee|slot/i);

  // Reviewing sent nothing: no walk-in exists, no money moved, the map has no walk-in card.
  expect(await doubles.walkInsPosted()).toBe(posted);
  expect(await walkIns(page)).toHaveLength(before);
  expect(await walletRupees(page)).toBe(walletBefore);
  await expect(mapWalkInCard(page)).toHaveCount(0);
});

test("2. typed yes, no, approve, reject, cancel and go ahead never send, reject or cancel the request", async ({ page }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;
  for (const typed of ["yes", "no", "approve", "reject", "cancel", "go ahead", "cancel my walk-in", "👍"]) {
    await ask(page, typed);
    await expect(assistant(page).getByText("Typing a reply doesn't approve or reject a walk-in request. Use Approve or Reject on the walk-in card.").last()).toBeVisible({ timeout: 30_000 });
    await expect(view(page)).toHaveAttribute("data-view", "review");
    await expect(requestCard(page).getByRole("button", { name: "Approve" })).toBeEnabled();
  }
  expect(await doubles.walkInsPosted()).toBe(posted);
  expect(await walkIns(page)).toHaveLength(before);
  await expect(mapWalkInCard(page)).toHaveCount(0);

  // Still the button's decision: Reject ends it.
  await requestCard(page).getByRole("button", { name: "Reject" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "rejected");
  expect(await doubles.walkInsPosted()).toBe(posted);
});

test("3. Approve (clicked twice): exactly one walk-in request is created, nothing is charged, and the map's walk-in card shows it as requested", async ({ page }) => {
  await logIn(page, D);
  const walletBefore = await walletRupees(page);
  const posted = await doubles.walkInsPosted();
  const before = await walkIns(page);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);

  const approve = requestCard(page).getByRole("button", { name: "Approve" });
  await approve.click();
  await approve.click({ force: true, timeout: 1_000 }).catch(() => undefined);
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });

  // What the card says: sent, the owner still decides, nothing started.
  const state = view(page);
  await expect(state).toContainText("Request sent to the station. The owner still has to accept it and choose the charger");
  await expect(state).toContainText("No booking fee is taken");
  await expect(state).not.toContainText(/accepted your|reserved a charger|Charging has started|confirmed|booked/i);
  await expect(requestCard(page).getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);

  // Exactly one POST /walk-ins reached EV Spot, and one new walk-in exists: requested, active, at this station, with this car.
  expect(await doubles.walkInsPosted()).toBe(posted + 1);
  const after = await walkIns(page);
  expect(after).toHaveLength(before.length + 1);
  const made = after.find((w) => !before.some((b) => b.id === w.id))!;
  expect([made.status, made.active, made.stationName]).toEqual(["requested", true, S.name]);
  expect(made.carLabel).toContain(SEED.car.nickname);
  expect(await walletRupees(page)).toBe(walletBefore); // a walk-in is paid for after charging, not now

  // The map's own walk-in card shows it, as requested only.
  await expect(mapWalkInCard(page)).toContainText("Waiting for the station to check a charger.", { timeout: 15_000 });
  await expect(mapWalkInCard(page)).not.toContainText(/is reserved for you|Charging at/);

  // Reloading shows the same one: it is not sent again.
  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });
  expect(await doubles.walkInsPosted()).toBe(posted + 1);
  expect(await walkIns(page)).toHaveLength(before.length + 1);
});

test("4. the owner's acceptance is a separate step: the request stays 'sent' in the chat, nothing new is sent, and the map card follows the owner", async ({ page, browser }) => {
  await logIn(page, D);
  const posted = await doubles.walkInsPosted();
  const before = await walkIns(page);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });
  const made = (await walkIns(page)).find((w) => !before.some((b) => b.id === w.id))!;
  expect(made.status).toBe("requested");

  // Until the owner acts, it is only requested.
  await expect(mapWalkInCard(page)).toContainText("Waiting for the station to check a charger.", { timeout: 15_000 });

  await ownerReservesCharger(browser, made.id);
  expect((await walkIns(page)).find((w) => w.id === made.id)!.status).toBe("accepted");

  // The chat's request is a record of what the driver sent: it does not turn into "accepted", and nothing was sent again.
  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });
  await expect(view(page)).not.toContainText(/accepted your|reserved a charger/i);
  expect(await doubles.walkInsPosted()).toBe(posted + 1);
  // The map's card follows the owner (after Refresh, as before).
  await page.getByRole("button", { name: "Close assistant" }).click();
  await mapWalkInCard(page).getByRole("button", { name: "Refresh walk-in" }).click();
  await expect(mapWalkInCard(page)).toContainText("is reserved for you", { timeout: 15_000 });

  // The driver cancels it on the map (the existing card), which is where cancelling lives; typing never does.
  await mapWalkInCard(page).getByRole("button", { name: "Cancel" }).click();
  await expect(mapWalkInCard(page)).toContainText("Cancelled. Nothing was charged.", { timeout: 15_000 });
  expect((await walkIns(page)).find((w) => w.id === made.id)!.status).toBe("cancelled");
});

test("5. Reject: the request is turned down, no walk-in is created, nothing is sent to the station", async ({ page }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;
  await requestCard(page).getByRole("button", { name: "Reject" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "rejected");
  await expect(requestCard(page)).toContainText("You rejected this request. Nothing was requested.");
  await expect(requestCard(page).getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);
  expect(await doubles.walkInsPosted()).toBe(posted);
  expect(await walkIns(page)).toHaveLength(before);
  await expect(mapWalkInCard(page)).toHaveCount(0);

  // It cannot be approved afterwards, even by reloading: the server has it as rejected.
  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", "rejected", { timeout: 30_000 });
  expect(await doubles.walkInsPosted()).toBe(posted);
});

test("6. the answer is lost after EV Spot made the walk-in: 'checking', then found by its key; one walk-in, never sent twice", async ({ page }) => {
  await logIn(page, D);
  const posted = await doubles.walkInsPosted();
  const before = await walkIns(page);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);

  await doubles.loseNextWalkInAnswer();
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  // Never shown as a failure, and never with a way to send it again, while the outcome is unknown.
  await expect(view(page)).toHaveAttribute("data-view", /unknown|succeeded/, { timeout: 30_000 });
  await expect(requestCard(page)).not.toContainText(/Nothing was requested|did not go through/);
  if ((await view(page).getAttribute("data-view")) === "unknown") {
    await expect(requestCard(page)).toContainText("Checking whether your request went through");
    await expect(requestCard(page).getByRole("button", { name: /Approve|Reject|Review again/ })).toHaveCount(0);
    // Typing at this point still does nothing.
    await ask(page, "yes");
    await expect(
      assistant(page)
        .getByText(/still checking whether your walk-in request went through|still being sent/)
        .last(),
    ).toBeVisible({ timeout: 30_000 });
  }
  // Reading the conversation finds the walk-in EV Spot made, by its key.
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 60_000 });
  await expect(requestCard(page)).toContainText("Request sent to the station. The owner still has to accept it");
  expect(await doubles.walkInsPosted()).toBe(posted + 1); // reconciled from GET /walk-ins, never sent again
  const after = await walkIns(page);
  expect(after).toHaveLength(before.length + 1);
  expect(after.find((w) => !before.some((b) => b.id === w.id))!.status).toBe("requested");
  await expect(mapWalkInCard(page)).toContainText("Waiting for the station to check a charger.", { timeout: 20_000 });
});

test("6b. the request never reaches EV Spot: after the deadline it is not sent again until the driver taps Send again", async ({ page }) => {
  await logIn(page, D);
  const posted = await doubles.walkInsPosted();
  const before = await walkIns(page);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);

  await doubles.walkInsOffline(true);
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "unknown", { timeout: 30_000 });
  await doubles.ageOpenRequests(10);
  await doubles.walkInsOffline(false); // EV Spot is reachable again, but the driver's time to approve has passed

  // Reading the conversation again, twice over, sends nothing.
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await openAssistant(page);
    await expect(requestCard(page)).toContainText("It won't be sent again unless you ask.", { timeout: 30_000 });
  }
  expect(await doubles.walkInsPosted()).toBe(posted);
  expect(await walkIns(page)).toHaveLength(before.length);

  await requestCard(page).getByRole("button", { name: "Send again" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 30_000 });
  expect(await doubles.walkInsPosted()).toBe(posted + 1);
  expect(await walkIns(page)).toHaveLength(before.length + 1);
});

test("7. reload and switch conversations while the request is being sent, and type meanwhile: it finishes once, and the card follows it", async ({ page }) => {
  await logIn(page, D);
  const posted = await doubles.walkInsPosted();
  const before = await walkIns(page);
  await openMap(page);
  await openAssistant(page);
  await newChat(page);
  await reviewWalkIn(page);

  // EV Spot's answer is held for a while: the agent keeps waiting for it whatever the browser does.
  await doubles.holdNextWalkInAnswer(20_000);
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "processing");
  // The card says so before the request has left the browser, and a reload would then take it back. So: once EV Spot has it.
  await expect.poll(() => doubles.walkInsPosted(), { timeout: 15_000 }).toBe(posted + 1);

  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", /processing|succeeded/, { timeout: 30_000 });
  if ((await view(page).getAttribute("data-view")) === "processing") {
    await expect(requestCard(page).getByRole("button", { name: "Approve" })).toBeDisabled();
    await ask(page, "yes"); // typing while it is being sent changes nothing
    // Either the agent says the request is still being sent, or (the held answer arrived just as the message did) the request has
    // already finished. Never a second request: the counts at the end of the test prove that.
    const stillSending = assistant(page).getByText("Your walk-in request is still being sent. The walk-in card shows its current status; typing a reply doesn't change it.");
    await expect.poll(async () => (await stillSending.count()) > 0 || (await view(page).getAttribute("data-view")) === "succeeded", { timeout: 30_000 }).toBe(true);
  }

  await newChat(page);
  await expect(requestCard(page)).toHaveCount(0);
  await assistant(page).getByRole("button", { name: "Chat history" }).click();
  await assistant(page)
    .getByRole("list", { name: "Your chats" })
    .getByRole("button", { name: /Find charging stations for my car/ })
    .first()
    .click();
  await expect(view(page)).toHaveAttribute("data-view", "succeeded", { timeout: 60_000 });

  expect(await doubles.walkInsPosted()).toBe(posted + 1);
  expect(await walkIns(page)).toHaveLength(before.length + 1);
});

test("8. expiry: the approval window passes while the card is open; Approve sends nothing; reloading shows it timed out; Review again makes a new request", async ({ page }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;
  await expect(requestCard(page)).toContainText(/Approve within [0-5]:\d\d/); // the 5-minute window, counted down

  // Time passes for the agent's open request (its deadline moves into the past). The card has not heard yet: pressing Approve
  // asks the agent service, which refuses an expired request and nothing reaches EV Spot.
  await doubles.ageOpenRequests(6);
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "expired", { timeout: 30_000 });
  await expect(requestCard(page)).toContainText("This request timed out. Nothing was requested.");
  await expect(requestCard(page).getByRole("button", { name: /^(Approve|Reject)$/ })).toHaveCount(0);
  expect(await doubles.walkInsPosted()).toBe(posted);
  expect(await walkIns(page)).toHaveLength(before);

  // Reloading shows the same: the server has it as expired.
  await page.reload();
  await openAssistant(page);
  await expect(view(page)).toHaveAttribute("data-view", "expired", { timeout: 30_000 });

  // Review again prepares a new request, for the same station and car, with a fresh window.
  await requestCard(page).getByRole("button", { name: "Review again" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
  await expect(requestCard(page)).toContainText(S.name);
  await expect(requestCard(page)).toContainText(/Approve within [0-5]:\d\d/);
  await requestCard(page).getByRole("button", { name: "Reject" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "rejected");
  expect(await doubles.walkInsPosted()).toBe(posted);
});

test("9. the station's price changes after review: nothing is sent; Review again shows the new price", async ({ page, browser }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;
  await expect(requestCard(page)).toContainText(`₹${S.tariffRupees.toFixed(2)}/kWh`);

  const owner = await signedIn(browser, SEED.owner);
  const setPrice = async (rupees: string) => {
    await owner.page.goto("/profile");
    await owner.page.getByRole("button", { name: /My stations/ }).click();
    await owner.page.getByRole("listitem").filter({ hasText: S.name }).getByRole("button", { name: "Edit" }).click();
    await owner.page.locator("#station-tariff").fill(rupees);
    await owner.page.getByRole("button", { name: "Save changes" }).click();
    await expect(owner.page.getByRole("listitem").filter({ hasText: S.name })).toContainText(`₹${rupees} per kWh`, { timeout: 15_000 });
  };
  try {
    await setPrice("15");
    await requestCard(page).getByRole("button", { name: "Approve" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "details_changed", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("The station's price changed since you reviewed it.");
    await expect(requestCard(page)).toContainText("Nothing was requested.");
    expect(await doubles.walkInsPosted()).toBe(posted);
    expect(await walkIns(page)).toHaveLength(before);

    await requestCard(page).getByRole("button", { name: "Review again" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "review", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("₹15.00/kWh");
    await requestCard(page).getByRole("button", { name: "Reject" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "rejected");
  } finally {
    await setPrice(String(S.tariffRupees));
    await owner.close();
  }
  expect(await doubles.walkInsPosted()).toBe(posted);
});

test("10. the car's connector no longer fits the station after review: nothing is sent, and the card says so", async ({ page }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;

  // The driver edits the car's connector in My cars (another tab): the station has no charger that fits it any more.
  const cars = await page.context().newPage();
  const setConnector = async (type: string) => {
    await cars.goto("/profile/cars");
    await cars.getByRole("button", { name: "Edit" }).first().click();
    await cars.locator("#car-connector").selectOption(type);
    await cars.getByRole("button", { name: "Save car" }).click();
    await expect(cars.getByText(type, { exact: true }).first()).toBeVisible();
  };
  try {
    await setConnector("Type 2");
    await requestCard(page).getByRole("button", { name: "Approve" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "unavailable", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("That station has no charger that fits your car's connector any more.");
    await expect(requestCard(page)).toContainText("Nothing was requested.");
    await expect(requestCard(page).getByRole("button", { name: /Approve|Reject|Review again/ })).toHaveCount(0);
    expect(await doubles.walkInsPosted()).toBe(posted);
    expect(await walkIns(page)).toHaveLength(before);
  } finally {
    await setConnector(SEED.car.connectorType);
    await cars.close();
  }
});

test("11. the station is no longer available after review (its owner is blocked): nothing is sent, and the card says so", async ({ page, browser }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;

  // The admin, in their own browser context, blocks the station's owner: its stations leave EV Spot's availability.
  const adminContext = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(adminContext);
  const adminPage = await adminContext.newPage();
  await logIn(adminPage, SEED.admin, { admin: true });
  const row = () => adminPage.getByRole("listitem").filter({ hasText: SEED.owner.email });
  try {
    await adminPage.goto("/admin/station-owners");
    await row().getByRole("button", { name: "Block", exact: true }).click();
    await adminPage.getByRole("alertdialog").getByRole("button", { name: "Block", exact: true }).click();
    await expect(row().getByRole("button", { name: "Unblock", exact: true })).toBeVisible();

    await requestCard(page).getByRole("button", { name: "Approve" }).click();
    await expect(view(page)).toHaveAttribute("data-view", "unavailable", { timeout: 30_000 });
    await expect(requestCard(page)).toContainText("That station can't take walk-in requests any more.");
    await expect(requestCard(page)).toContainText("Nothing was requested.");
    expect(await doubles.walkInsPosted()).toBe(posted);
    expect(await walkIns(page)).toHaveLength(before);
  } finally {
    await row().getByRole("button", { name: "Unblock", exact: true }).click();
    await adminPage.getByRole("alertdialog").getByRole("button", { name: "Unblock", exact: true }).click();
    await expect(row().getByRole("button", { name: "Block", exact: true })).toBeVisible();
    await adminContext.close();
  }
});

test("12. a walk-in is already in progress: a new request is refused at review, and one reviewed earlier is refused at Approve without being sent", async ({ page }) => {
  await startReview(page);
  const posted = await doubles.walkInsPosted();
  const before = (await walkIns(page)).length;

  // The driver asks for a charger with the map's own walk-in button (not the assistant), in another tab, after reviewing here.
  const other = await page.context().newPage();
  await other.goto("/");
  await expect(other.getByRole("region", { name: "Map" }).first()).toBeVisible({ timeout: 30_000 });
  const { openStationOnMap } = await import("../support/fixtures");
  await openStationOnMap(other, S);
  await other.getByRole("button", { name: "Walk here" }).click();
  await other.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
  await expect(other.getByText("Request sent. The station will check a charger for you.")).toBeVisible();
  await other.close();
  expect(await walkIns(page)).toHaveLength(before + 1);
  // The map's own dialog calls the API directly, not through the agent service's proxy: the agent sent nothing.
  const postedByDialog = await doubles.walkInsPosted();
  expect(postedByDialog).toBe(posted);

  // Approve: the agent service checks again with EV Spot and stops before sending anything.
  await requestCard(page).getByRole("button", { name: "Approve" }).click();
  await expect(view(page)).toHaveAttribute("data-view", "already_active", { timeout: 30_000 });
  await expect(requestCard(page)).toContainText("You already have a walk-in in progress.");
  await expect(requestCard(page)).toContainText("Nothing was requested.");
  await expect(requestCard(page)).toContainText("Your current walk-in is on the map.");
  expect(await doubles.walkInsPosted()).toBe(postedByDialog);
  expect(await walkIns(page)).toHaveLength(before + 1);

  // A new review is refused too, with the agent service's own message at the button.
  await newChat(page);
  await findStation(page);
  await reviewButton(page).click();
  await expect(
    assistant(page)
      .getByRole("alert")
      .filter({ hasText: /already have a walk-in/i })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect(assistant(page).getByRole("region", { name: `Walk-in request: ${S.name}` })).toHaveCount(0); // no request card is made in this chat
  expect(await doubles.walkInsPosted()).toBe(postedByDialog);
});
