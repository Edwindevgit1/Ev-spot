import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { API_URL, SEED } from "./seed";

/**
 * A minimal map style served in place of OpenFreeMap's. The map, its station pins and their clicks all still run for
 * real; only the third-party basemap (roads, water) is left out, so tests do not depend on an outside service.
 */
const BLANK_MAP_STYLE = { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": "#e8efe9" } }] };

const isLocal = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

/**
 * Answers every request that would leave this machine: the map style gets the blank style above, geocoding gets no
 * results, and anything else (map tiles, terrain, Google's sign-in script) is refused. The app's own requests go through
 * untouched. Apply it to every browser context a test opens, so nothing ever reaches a third party.
 */
export async function isolateFromInternet(context: BrowserContext): Promise<void> {
  await context.route(
    (url) => !isLocal(url),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "tiles.openfreemap.org" && url.pathname.startsWith("/styles/")) return route.fulfill({ json: BLANK_MAP_STYLE });
      if (url.hostname === "nominatim.openstreetmap.org") return route.fulfill({ json: [] });
      return route.abort("blockedbyclient");
    },
  );
}

/** Playwright's `test`, with the default browser context isolated from the internet. */
export const test = base.extend({
  context: async ({ context }, use) => {
    await isolateFromInternet(context);
    await use(context);
  },
});

export { expect };

type Account = { email: string; password: string };

/** Signs in through the real login page. Admins use the admin sign-in page. */
export async function logIn(page: Page, account: Account, { admin = false } = {}): Promise<void> {
  await page.goto(admin ? "/admin/login" : "/login");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(account.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

/** The verification or reset code the app "emailed", read from the E2E API server's in-memory mailbox. */
export async function emailedCode(email: string): Promise<string> {
  await expect.poll(async () => (await fetch(`${API_URL}/__e2e/last-code?email=${encodeURIComponent(email)}`)).status, { message: `no code emailed to ${email}` }).toBe(200);
  const body = (await (await fetch(`${API_URL}/__e2e/last-code?email=${encodeURIComponent(email)}`)).json()) as { data: { code: string } };
  return body.data.code;
}

/**
 * Finds a station on the driver's map like a person would: types its coordinates into the search box, waits until the
 * station's pin is under the pointer, then clicks it (the pin is drawn on the map canvas, pointing at the spot).
 *
 * It must not click before then. A click on empty map picks a destination, and with the driver's position shared the map
 * then draws a route and moves to fit it, so the station is no longer where the next click would land. A loaded station
 * list is not enough to click on: the pin is drawn a moment later, and the camera may still be flying.
 */
export async function openStationOnMap(page: Page, station: { name: string; latitude: number; longitude: number }): Promise<void> {
  const map = page.getByRole("region", { name: "Map" }).first();
  await expect(map).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search for a place" });
  await search.fill(`${station.latitude}, ${station.longitude}`);
  await search.press("Enter");

  const box = (await map.boundingBox())!;
  const card = page.getByLabel(`Charging station ${station.name}`);
  // The pin's tip is on the spot and the icon sits above it, so aim just above the centre.
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2 - 14;
  await expect(async () => {
    // The map shows a pointer cursor when a pin is under the mouse (the same hit test its click uses). It only looks
    // when the mouse moves, so move off and back.
    await page.mouse.move(x, y - 80);
    await page.mouse.move(x, y);
    await expect(map.locator("canvas").first()).toHaveCSS("cursor", "pointer", { timeout: 250 });
    await page.mouse.click(x, y);
    await expect(card).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
}

/** Tomorrow's date in India time, as the booking dialog's date input wants it (YYYY-MM-DD). */
export function tomorrowIst(): string {
  const ist = new Date(Date.now() + 330 * 60_000 + 24 * 60 * 60_000);
  return ist.toISOString().slice(0, 10);
}

export { SEED };
