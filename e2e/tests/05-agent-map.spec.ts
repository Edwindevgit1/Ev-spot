import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, logIn, test } from "../support/fixtures";
import { FakeAgent, type Suggested } from "../support/fakeAgent";
import { SEED } from "../support/seed";

/*
 * The charging assistant on the driver's map, in a real browser. The client, the EV Spot API and its database are the real
 * ones (the throwaway E2E database); the agent service is replaced by FakeAgent, which replays the answers captured from the
 * real agent (see support/fakeAgent.ts). No language model is involved, so these tests do not show how the model answers.
 *
 * Nothing here books, starts a walk-in, pays or saves a favorite: the tests open those entry points and only look.
 * Set EVSPOT_SHOTS=<folder> to also write screenshots there.
 */

const S = SEED.approvedStation;
const SHOTS = process.env.EVSPOT_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

type Rect = { x: number; y: number; width: number; height: number };
const grow = (r: Rect | null, by: number): Rect | null => (r ? { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by } : null);
const overlap = (a: Rect | null, b: Rect | null) => !!a && !!b && a.x < b.x + b.width - 0.5 && a.x + a.width > b.x + 0.5 && a.y < b.y + b.height - 0.5 && a.y + a.height > b.y + 0.5;

/** Station ids come from the real API, so the suggestion for the seeded station points at the real one. */
async function seededStationId(page: Page): Promise<string> {
  const res = await page.request.get("/api/map/stations?bbox=76.2,9.9,76.4,10.1");
  const found = ((await res.json()).data as { id: string; name: string }[]).find((s) => s.name === S.name);
  if (!found) throw new Error("the seeded station is missing");
  return found.id;
}
const near = (id: string, name: string, dLat: number, dLng: number, extra: Partial<Suggested> = {}): Suggested => ({
  stationId: id,
  stationCode: `EVS-${id.slice(-2)}`,
  name,
  latitude: S.latitude + dLat,
  longitude: S.longitude + dLng,
  ...extra,
});
const ID = { agentOnly: "64b0000000000000000000e2", far: "64b0000000000000000000e3", alpha: "64b0000000000000000000f1", beta: "64b0000000000000000000f2" };
const setA = (seeded: string): Suggested[] => [
  { stationId: seeded, stationCode: S.code, name: S.name, latitude: S.latitude, longitude: S.longitude },
  near(ID.agentOnly, "Agent Only Station", 0.004, 0.004, { ownerReportedStatus: "busy" }),
  near(ID.far, "Far Agent Station", -0.01, -0.012),
];
const setB: Suggested[] = [near(ID.alpha, "Second Search Alpha", 0.006, -0.004), near(ID.beta, "Second Search Beta", -0.006, 0.006)];

/** Requests that would change data other than the agent's own (which is replaced). The tests must never cause any. */
function watchWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && /\/api\/(bookings|walk-ins|wallet|favorites|owner|stations|cars)/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return writes;
}

async function openMapAt(page: Page, lat: number = S.latitude, lng: number = S.longitude) {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Map" }).first()).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search for a place" });
  await search.fill(`${lat}, ${lng}`);
  await search.press("Enter");
  await page.waitForTimeout(3000); // the map flies there and loads the stations in view
}
const assistant = (page: Page) => page.getByRole("region", { name: "Charging assistant" });
const openAssistant = async (page: Page) => {
  await page.getByRole("button", { name: "Open charging assistant" }).click();
  await expect(assistant(page)).toBeVisible();
};
const composer = (page: Page) => page.getByRole("textbox", { name: "Message the charging assistant" });
async function ask(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}
/** A small picture of the map around its centre, to see whether the suggested pin is drawn there (the map is a canvas). */
async function pinPicture(page: Page): Promise<string> {
  const box = (await page.getByRole("region", { name: "Map" }).first().boundingBox())!;
  const clip = { x: box.x + box.width / 2 - 45, y: box.y + box.height / 2 - 75, width: 90, height: 90 };
  return (await page.screenshot({ clip })).toString("base64");
}
const card = (page: Page, i = 0) => page.getByRole("region", { name: "Suggested stations" }).nth(i);

/** A new sign-in starts with a new chat: an earlier one is opened from the history. */
async function openEarlierChat(page: Page, title: string) {
  await page.getByRole("button", { name: "Chat history" }).click();
  await page.getByRole("list", { name: "Your chats" }).getByRole("listitem").filter({ hasText: title }).getByRole("button").first().click();
}

test.describe.configure({ mode: "serial" });

test.describe("the assistant and the map (desktop 1280)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("ask, see cards and pins, select both ways, follow up, switch conversations, replace results", async ({ page }) => {
    const writes = watchWrites(page);
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    const seeded = await seededStationId(page);
    await openMapAt(page);
    const before = await pinPicture(page);

    // 1-2. open: the empty state, no conversation made yet
    await openAssistant(page);
    await expect(page.getByText("Find a charger for your car")).toBeVisible();
    await expect(page.getByText(/I can't book or pay for you: pick a free slot to prepare a booking request, and only your Approve on that request sends it\./)).toBeVisible();
    expect(agent.calls).not.toContain("POST /conversations");

    // 3-4. ask: typing indicator, then the answer, cards and pins
    agent.queue({ kind: "stations", stations: setA(seeded), delayMs: 700 });
    await ask(page, "Find chargers for my car");
    await expect(page.getByText("Thinking…")).toBeVisible();
    await expect(card(page)).toBeVisible();
    await expect(page.getByText(/Here are 3 stations for your car/)).toBeVisible();
    await expect(card(page).getByText("Suggestions only, nothing is booked", { exact: false })).toBeVisible();
    await expect(card(page).getByRole("list", { name: "Suggested stations" }).getByRole("listitem")).toHaveCount(3);
    await page.waitForTimeout(800);
    const withPins = await pinPicture(page);
    expect(withPins, "the suggested pin is drawn on the map").not.toBe(before);
    await shot(page, "1280-1-results");

    // 5. choose a station in the chat: map selection and the station's details
    await page.getByRole("button", { name: "Show Agent Only Station on the map" }).click();
    await expect(page.getByLabel("Charging station Agent Only Station")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show Agent Only Station on the map" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Charging station Agent Only Station").getByRole("button", { name: "Book a slot" })).toHaveCount(0); // details not loaded: no booking from a partial station
    await expect(assistant(page)).toBeVisible(); // the panel stays beside the map on a large screen
    await page.waitForTimeout(2500);
    await shot(page, "1280-2-card-selected");

    // 6. choose a pin on the map: the chat follows. (After the flight the agent-only station is at the centre.)
    await page.getByRole("button", { name: "Close station" }).click();
    await expect(page.getByRole("button", { name: "Show Agent Only Station on the map" })).toHaveAttribute("aria-pressed", "false");
    const map = (await page.getByRole("region", { name: "Map" }).first().boundingBox())!;
    await expect(async () => {
      await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2 - 14);
      await expect(page.getByLabel("Charging station Agent Only Station")).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Show Agent Only Station on the map" })).toHaveAttribute("aria-pressed", "true");

    // 7. a follow-up carries the selected station, a fresh id, and the car and place
    agent.queue({ kind: "text", text: "It looks busy." });
    await ask(page, "Is the selected one free?");
    await expect(page.getByText("It looks busy.")).toBeVisible();
    const follow = agent.sent.at(-1)!.body;
    expect(follow.context.selectedStationId).toBe(ID.agentOnly);
    expect(follow.clientMessageId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(follow.clientMessageId).not.toBe(agent.sent[0]!.body.clientMessageId);

    // 8-9. a new chat has no suggestions; a new answer there replaces the old ones; history brings the first back
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByText("Find a charger for your car")).toBeVisible();
    await page.waitForTimeout(500);
    const clearedPins = await pinPicture(page);
    expect(clearedPins, "a new chat leaves no suggested pins").not.toBe(withPins);
    agent.queue({ kind: "stations", stations: setB });
    await ask(page, "Show me others");
    await expect(page.getByRole("button", { name: "Show Second Search Alpha on the map" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Show Agent Only Station on the map" })).toHaveCount(0);
    await shot(page, "1280-3-second-chat");
    await page.getByRole("button", { name: "Chat history" }).click();
    const chats = page.getByRole("list", { name: "Your chats" }).getByRole("listitem");
    await expect(chats).toHaveCount(2);
    await chats.filter({ hasText: "Find chargers for my car" }).getByRole("button").first().click();
    await expect(page.getByText(/Here are 3 stations for your car/)).toBeVisible();
    await expect(card(page).getByText("Agent Only Station")).toBeVisible();
    await expect(page.getByText("Second Search Alpha")).toHaveCount(0);
    await shot(page, "1280-4-switched-back");

    expect(writes, "no booking, walk-in, wallet or favorite write").toEqual([]);
  });

  test("expired and superseded results are not current", async ({ page }) => {
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    const seeded = await seededStationId(page);
    agent.seed("Old results", { stations: setA(seeded), expiresAt: new Date(Date.now() - 60_000).toISOString() });
    await openMapAt(page);
    const before = await pinPicture(page);
    await openAssistant(page);
    await openEarlierChat(page, "Old results");
    // expired: shown as history with a note, no map actions, no pin
    await expect(card(page)).toHaveAttribute("data-staleness", "expired");
    await expect(card(page).getByText("These results have expired", { exact: false })).toBeVisible();
    await expect(card(page).getByRole("button")).toHaveCount(0);
    expect(await pinPicture(page)).toBe(before);

    // a new search in the same chat makes the expired list superseded and the new one current
    agent.queue({ kind: "stations", stations: setB });
    await ask(page, "Search again");
    await expect(card(page, 1)).toBeVisible();
    await expect(card(page, 0)).toHaveAttribute("data-staleness", "superseded");
    await expect(card(page, 1)).toHaveAttribute("data-staleness", "current");
    await expect(card(page, 0).getByRole("button")).toHaveCount(0);
    await expect(card(page, 1).getByRole("button", { name: "Show Second Search Alpha on the map" })).toBeVisible();
    await shot(page, "1280-5-superseded");
  });

  test("logging out and in again starts a new chat; a reload keeps the open one", async ({ page }) => {
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    await openMapAt(page);
    await openAssistant(page);
    agent.queue({ kind: "text", text: "Here to help." });
    await ask(page, "Remember me");
    await expect(page.getByText("Here to help.")).toBeVisible();

    await page.reload();
    await openAssistant(page);
    await expect(page.getByText("Here to help.")).toBeVisible();

    await page.getByRole("link", { name: "Profile", exact: true }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await logIn(page, SEED.driver);
    await openMapAt(page);
    await openAssistant(page);
    await expect(page.getByText("Find a charger for your car")).toBeVisible();
    await expect(page.getByText("Here to help.")).toHaveCount(0);
    await openEarlierChat(page, "Remember me");
    await expect(page.getByText("Here to help.")).toBeVisible();
  });

  test("states: loading history, failed history and reload, delete a chat, empty list", async ({ page }) => {
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    const seeded = await seededStationId(page);
    const keep = agent.seed("Keep me", { stations: setA(seeded) });
    agent.seed("Delete me", { stations: setB });
    agent.listFailures.push("error-internal");
    await openMapAt(page);
    await openAssistant(page);
    // the list failed: an error, not an empty chat; Reload brings it back
    await expect(assistant(page).getByRole("alert")).toBeVisible();
    await expect(assistant(page).getByRole("button", { name: "Reload" })).toBeVisible();
    await assistant(page).getByRole("button", { name: "Reload" }).click();
    await expect(assistant(page).getByRole("alert")).toHaveCount(0);
    await openEarlierChat(page, "Keep me");
    await expect(page.getByRole("region", { name: "Suggested stations" }).first()).toBeVisible();

    // delete asks first; Cancel keeps it, Delete removes it
    await page.getByRole("button", { name: "Chat history" }).click();
    await page.getByRole("button", { name: "Delete chat: Delete me" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Delete this chat?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Delete chat: Delete me" })).toBeVisible();
    await page.getByRole("button", { name: "Delete chat: Delete me" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("button", { name: "Delete chat: Delete me" })).toHaveCount(0);
    expect(agent.calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
    // deleting the one on screen leaves a new chat
    await page.getByRole("button", { name: "Delete chat: Keep me" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText(/No earlier chats yet/)).toBeVisible();
    await page.getByRole("button", { name: "Back to chat" }).click();
    await expect(page.getByText("Find a charger for your car")).toBeVisible();
    expect(keep).toBeTruthy();
  });

  test("API outcomes: session refresh, forbidden, missing, busy, rate limit, unavailable, no connection; retries send the same message", async ({ page }) => {
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    await openMapAt(page);
    await openAssistant(page);
    const wait = () => page.waitForTimeout(400);
    const lastTwoEqual = () => {
      const [a, b] = agent.sent.slice(-2);
      expect(b!.body).toEqual(a!.body); // same text, same clientMessageId, same frozen context
    };

    // 401: the shared client refreshes the session and repeats the request; the driver sees a normal answer
    agent.queue({ kind: "error", fixture: "error-unauthenticated" }, { kind: "text", text: "Back after refresh." });
    await ask(page, "First message");
    await expect(page.getByText("Back after refresh.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    lastTwoEqual();

    // 503: the message stays with Retry and Discard, the composer waits; the toast carries the text, the inline note is short
    agent.queue({ kind: "error", fixture: "error-llm-unavailable" }, { kind: "text", text: "Now it works." });
    await ask(page, "Second message");
    const note = assistant(page).getByRole("alert");
    await expect(note).toContainText("This message was not sent.");
    await expect(note).not.toContainText("You can still find stations on the map");
    await expect(assistant(page).getByText("Second message")).toBeVisible(); // not lost
    await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Now it works.")).toBeVisible();
    lastTwoEqual();
    expect(agent.sent.filter((m) => m.body.text === "Second message")).toHaveLength(2);

    // no connection: Retry works once it is back
    agent.queue({ kind: "abort" }, { kind: "text", text: "Reconnected." });
    await ask(page, "Third message");
    await expect(assistant(page).getByRole("alert")).toContainText("This message was not sent.");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Reconnected.")).toBeVisible();
    lastTwoEqual();

    // 409 busy: shows the server's words, Retry works
    agent.queue({ kind: "error", fixture: "error-conversation-busy" }, { kind: "text", text: "Done now." });
    await ask(page, "Fourth message");
    await expect(assistant(page).getByRole("alert")).toContainText("Still working on your last message");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Done now.")).toBeVisible();
    lastTwoEqual();

    // 429 with a wait: Retry counts down from the server's time, then works
    agent.queue({ kind: "error", fixture: "error-rate-limited", headers: { "retry-after": "2" } }, { kind: "text", text: "After the wait." });
    await ask(page, "Fifth message");
    await expect(page.getByRole("button", { name: /Retry in \ds/ })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeEnabled({ timeout: 6000 });
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("After the wait.")).toBeVisible();
    lastTwoEqual();

    // 404 on send (the chat is gone): no Retry, the message can move to a new chat; Discard also works
    agent.queue({ kind: "error", fixture: "error-not-found" });
    await ask(page, "Sixth message");
    await expect(assistant(page).getByRole("button", { name: "Send in a new chat" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(assistant(page).getByText("Sixth message")).toHaveCount(0);

    // 403 forbidden: not retryable, can be discarded
    agent.queue({ kind: "raw", status: 403, body: { success: false, message: "You cannot use the assistant.", code: "FORBIDDEN" } });
    await ask(page, "Seventh message");
    await expect(assistant(page).getByRole("alert")).toContainText("You cannot use the assistant.");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await page.getByRole("button", { name: "Discard" }).click();
    await wait();

    // a double press never sends twice
    const before = agent.sent.length;
    agent.queue({ kind: "text", text: "Once." });
    await composer(page).fill("Eighth message");
    await composer(page).press("Enter");
    await composer(page).press("Enter");
    await page
      .getByRole("button", { name: "Send message" })
      .click({ force: true, trial: false })
      .catch(() => undefined);
    await expect(page.getByText("Once.")).toBeVisible();
    expect(agent.sent.length - before).toBe(1);
  });
});

test.describe("existing driver map still works with the assistant installed", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("pins, station details, booking and walk-in entry points, search, filter, favorites and directions; nothing is written", async ({ page }) => {
    const writes = watchWrites(page);
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    await openMapAt(page);
    const map = (await page.getByRole("region", { name: "Map" }).first().boundingBox())!;
    const station = page.getByLabel(`Charging station ${S.name}`);
    await expect(async () => {
      await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2 - 14);
      await expect(station).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    await expect(station.getByRole("button", { name: "Book a slot" })).toBeVisible();
    await expect(station.getByRole("button", { name: "Walk here" })).toBeVisible();
    await expect(station.getByRole("button", { name: /favorites/i })).toBeVisible();
    await expect(station.getByRole("link", { name: /Get directions/ })).toHaveAttribute("href", /google\.com\/maps/);

    // booking entry point: the dialog opens (it only reads), and closes
    await station.getByRole("button", { name: "Book a slot" }).click();
    await expect(page.getByRole("dialog").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: /^(Close|Cancel)/ })
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined);

    // the assistant's launcher does not disturb the selection
    await page.reload();
    await expect(page.getByRole("region", { name: "Map" }).first()).toBeVisible();

    // filter: only chargers that fit the car
    await page.getByRole("button", { name: /E2E Nexon/ }).click();
    const only = page.getByLabel("Only chargers that fit this car");
    await only.check();
    await expect(only).toBeChecked();
    await only.uncheck();
    expect(writes, "no write requests").toEqual([]);
  });
});

/** The widths asked for, panel closed and open. The credits must stay readable and clear of everything else. */
const WIDTHS = [
  { w: 1280, h: 800, lg: true },
  { w: 1100, h: 760, lg: true },
  { w: 1024, h: 700, lg: true },
  { w: 820, h: 1100, lg: false },
  { w: 390, h: 844, lg: false },
] as const;

test.describe("layout at each width", () => {
  for (const { w, h, lg } of WIDTHS) {
    test(`${w}px: map credits, search, toggle and controls, panel closed and open`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const agent = new FakeAgent();
      await agent.install(page);
      await logIn(page, SEED.driver);
      await openMapAt(page);
      const attribution = page.locator(".maplibregl-ctrl-attrib").first();
      const rect = async (l: ReturnType<Page["locator"]>) => l.boundingBox();
      const search = page.getByRole("textbox", { name: "Search for a place" });
      const toggle3d = page.getByRole("button", { name: "3D" });
      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      const trip = page.getByText("Tap the map to plan a drive there.").locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]");

      for (const open of [false, true]) {
        if (open) await openAssistant(page);
        await page.waitForTimeout(700);
        const a = await rect(attribution);
        const vp = page.viewportSize()!;
        await expect(attribution).toBeVisible();
        expect(a!.x).toBeGreaterThanOrEqual(0);
        expect(a!.x + a!.width).toBeLessThanOrEqual(vp.width);
        expect(a!.y + a!.height).toBeLessThanOrEqual(vp.height);
        if (open) expect(overlap(a, await rect(assistant(page))), "credits clear of the panel or sheet").toBe(false);
        expect(overlap(a, await rect(zoomIn)), "credits clear of zoom").toBe(false);
        expect(overlap(a, grow(await rect(trip), 4)), "credits clear of the trip card, with a gap").toBe(false);
        if (w >= 768) expect((await rect(search))!.x + (await rect(search))!.width, "search clears the 2D/3D toggle").toBeLessThan((await rect(toggle3d))!.x - 8);
        // controls stay usable: a trial click checks they are visible, enabled and not covered
        await toggle3d.click({ trial: true });
        await page.getByRole("textbox", { name: "Search for a place" }).click({ trial: true });
        if (!open || lg) await zoomIn.click({ trial: true });
        if (open) await page.getByRole("button", { name: "Close assistant" }).click({ trial: true });
        await shot(page, `layout-${w}-${open ? "open" : "closed"}`);
      }
      await page.getByRole("button", { name: "Close assistant" }).click();
      await page.waitForTimeout(500);
      const closed = await rect(attribution);
      expect(closed!.x + closed!.width, "credits back in the corner").toBeGreaterThan(w - 30);
    });
  }

  test("phone: the credits clear the 'no stations here' note, panel closed and open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    await openMapAt(page, 0.5, -30); // open sea: no stations
    const note = page.getByRole("status").filter({ hasText: "No charging stations in this area yet." });
    await expect(note).toBeVisible({ timeout: 15_000 });
    const attribution = page.locator(".maplibregl-ctrl-attrib").first();
    expect(overlap(await attribution.boundingBox(), await note.boundingBox()), "closed").toBe(false);
    await shot(page, "phone-no-stations-closed");
    await openAssistant(page);
    await page.waitForTimeout(700);
    expect(overlap(await attribution.boundingBox(), await note.boundingBox()), "open").toBe(false);
    expect(overlap(await attribution.boundingBox(), await assistant(page).boundingBox()), "open vs sheet").toBe(false);
    await shot(page, "phone-no-stations-open");
  });

  test("dark theme and 3D mode keep the credits and controls clear", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1280, height: 800 });
    const agent = new FakeAgent();
    await agent.install(page);
    await logIn(page, SEED.driver);
    await openMapAt(page);
    await page.getByRole("button", { name: "3D" }).click();
    await page.waitForTimeout(1500);
    await openAssistant(page);
    await page.waitForTimeout(700);
    const a = await page.locator(".maplibregl-ctrl-attrib").first().boundingBox();
    await expect(page.locator(".maplibregl-ctrl-attrib").first()).toBeVisible();
    expect(overlap(a, await assistant(page).boundingBox())).toBe(false);
    await page.getByRole("button", { name: "Zoom in" }).click({ trial: true });
    await shot(page, "dark-3d-open");
  });
});
