import { expect, logIn, SEED, test } from "../support/fixtures";

/*
 * A station owner: signs in, sees their stations with each one's review status, lists a new station (which waits for
 * an admin), and opens the pages where they manage bookings and earnings. The full booking workflow, from the
 * owner's side and the driver's, is in 04-charging.spec.ts.
 */
test.describe.configure({ mode: "serial" });

const newStation = { name: "E2E Vyttila Charge Point", address: "Vyttila Junction, Kochi, Kerala", latitude: "9.9673", longitude: "76.3204", tariff: "15", powerKw: "60" };

test("the owner signs in and lands on their profile as a station owner", async ({ page }) => {
  await logIn(page, SEED.owner);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText("Station owner").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /My stations/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Station bookings/ })).toBeVisible();
  // Owners do not book chargers, so they have no driver sections.
  await expect(page.getByRole("button", { name: /My cars/ })).toHaveCount(0);
});

test("the owner sees each of their stations with its review status", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.getByRole("button", { name: /My stations/ }).click();

  const approved = page.getByRole("listitem").filter({ hasText: SEED.approvedStation.name });
  const pending = page.getByRole("listitem").filter({ hasText: SEED.pendingStation.name });
  await expect(approved).toContainText("Approved");
  await expect(pending).toContainText("Awaiting review");
});

test("the owner lists a new station, which waits for an admin before drivers can see it", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.getByRole("button", { name: /My stations/ }).click();
  await page.getByRole("button", { name: "Add station" }).click();

  await page.getByRole("textbox", { name: "Station name", exact: true }).fill(newStation.name);
  await page.getByRole("textbox", { name: "Address", exact: true }).fill(newStation.address);
  await page.locator("#station-provider").selectOption("station_owner");
  await page.locator("#station-tariff").fill(newStation.tariff);
  await page.locator("#station-lat").fill(newStation.latitude);
  await page.locator("#station-lng").fill(newStation.longitude);
  await page.locator("#connector-type-0").selectOption("CCS2");
  await page.locator("#connector-kw-0").fill(newStation.powerKw);
  await page.getByRole("button", { name: "Add station" }).last().click();

  const row = page.getByRole("listitem").filter({ hasText: newStation.name });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Awaiting review");
});

test("the station form refuses missing details instead of sending them", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.getByRole("button", { name: /My stations/ }).click();
  await page.getByRole("button", { name: "Add station" }).click();
  await page.getByRole("button", { name: "Add station" }).last().click();
  // Nothing is sent: the form stays open and says what is missing.
  await expect(page.getByText("Enter a station name of 2 to 80 characters.").first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Station name", exact: true })).toBeVisible();
});

test("the owner opens their bookings and their earnings wallet", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.getByRole("button", { name: /Station bookings/ }).click();
  await expect(page).toHaveURL(/\/owner\/bookings$/);
  await expect(page.getByRole("heading", { name: "Bookings" })).toBeVisible();

  await page.goto("/owner/wallet");
  await expect(page.getByText("Earnings balance")).toBeVisible();
});

test("a driver cannot open the owner's pages", async ({ page }) => {
  await logIn(page, SEED.driver);
  await page.goto("/owner/bookings");
  await expect(page).toHaveURL(/\/$/);
});
