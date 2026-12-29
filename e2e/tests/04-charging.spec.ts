import { expect, logIn, openStationOnMap, SEED, test, TEST_DAY } from "../support/fixtures";
import type { Page } from "@playwright/test";

/*
 * The charging workflow as the app implements it, from both sides:
 *   1. The driver requests a one-hour slot at a station, paying the ₹30 booking fee from their wallet.
 *   2. The station owner confirms the booking (the owner, not an admin, approves bookings in EV Spot).
 *   3. The owner starts charging when the car arrives, then completes the session with the energy delivered.
 *   4. The driver pays for that energy from their wallet, and the session is marked completed.
 *   5. Both see the final status and the money: the driver's wallet, and the owner's earnings.
 * Payments are wallet payments on the test server. No real payment is made.
 */
test.describe.configure({ mode: "serial" });

const SLOT = "10:00 – 11:00";
const FEE = 30;
const KWH = 18.5;
const ENERGY = KWH * SEED.approvedStation.tariffRupees; // ₹222
const rupees = (n: number) => `₹${n.toFixed(2)}`;

/** The driver's "My bookings" card for the booking at the seeded station. */
async function driverBooking(page: Page) {
  await page.goto("/profile/bookings");
  return page.getByRole("listitem").filter({ hasText: SEED.approvedStation.name }).first();
}

/** The owner's detail page for that booking. */
async function ownerBookingDetail(page: Page) {
  await page.goto("/owner/bookings");
  await page
    .getByRole("link", { name: /View details of booking/ })
    .first()
    .click();
  await expect(page.getByText("Next step")).toBeVisible();
}

test("1. the driver requests a slot from the map, and the booking fee is taken from the wallet", async ({ page }) => {
  await logIn(page, SEED.driver);
  await openStationOnMap(page, SEED.approvedStation);
  await page.getByRole("button", { name: "Book a slot" }).click();

  const dialog = page.getByRole("dialog", { name: SEED.approvedStation.name });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#booking-car")).toContainText(SEED.car.nickname);
  await dialog.locator("#booking-soc-current").fill("20");
  await dialog.locator("#booking-soc-target").fill("80");
  await dialog.locator("#booking-date").fill(TEST_DAY);
  await dialog.getByRole("radio", { name: SLOT }).click();

  // The estimate: 40 kWh × (80 − 20)% = 24 kWh at ₹12/kWh, and only the ₹30 fee is paid now.
  await expect(dialog).toContainText("24 kWh");
  await expect(dialog).toContainText(rupees(24 * SEED.approvedStation.tariffRupees));
  await expect(dialog).toContainText(rupees(FEE));

  await dialog.getByRole("button", { name: `Request ${SLOT}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Pay and request" }).click();
  await expect(page.getByText(/Slot requested/)).toBeVisible();

  const booking = await driverBooking(page);
  await expect(booking).toContainText("Pending");
  await page.goto("/profile/wallet");
  await expect(page.getByText("Wallet balance").locator("xpath=following-sibling::p[1]")).toHaveText(rupees(SEED.driver.walletRupees - FEE));
});

test("2. the station owner sees the request and confirms it", async ({ page }) => {
  await logIn(page, SEED.owner);
  await ownerBookingDetail(page);
  await expect(page.getByText(SEED.driver.name).first()).toBeVisible();

  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByText("Booking confirmed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start charging", exact: true })).toBeEnabled();
});

test("3. the owner starts charging when the car arrives, then completes the session with the energy delivered", async ({ page }) => {
  await logIn(page, SEED.owner);
  await ownerBookingDetail(page);

  await page.getByRole("button", { name: "Start charging", exact: true }).click();
  await page.locator("#booking-soc-now").fill("20");
  await page.getByRole("alertdialog").getByRole("button", { name: "Start charging session" }).click();
  await expect(page.getByText("Charging started.")).toBeVisible();

  await page.getByRole("button", { name: "Complete charging session" }).click();
  const complete = page.getByRole("alertdialog");
  // Energy above the car's 40 kWh battery cannot be entered.
  await complete.locator("#consumed-kwh").fill("41");
  await expect(complete.getByRole("button", { name: /Complete/ })).toBeDisabled();
  await complete.locator("#consumed-kwh").fill(String(KWH));
  await complete.getByRole("button", { name: "Complete and request payment" }).click();

  await expect(page.getByText(`was asked to pay ${rupees(ENERGY)} for ${KWH} kWh`)).toBeVisible();
});

test("4. the driver pays for the energy from the wallet, and the session is completed", async ({ page }) => {
  await logIn(page, SEED.driver);
  const booking = await driverBooking(page);
  await expect(booking).toContainText("Awaiting payment");
  await expect(booking).toContainText(`Pay ${rupees(ENERGY)} to complete your session.`);

  await booking.getByRole("button", { name: `Pay ${rupees(ENERGY)} from wallet` }).click();

  await expect(booking).toContainText("Completed");
  await expect(booking.getByRole("button", { name: /from wallet/ })).toHaveCount(0);
  await page.goto("/profile/wallet");
  await expect(page.getByText("Wallet balance").locator("xpath=following-sibling::p[1]")).toHaveText(rupees(SEED.driver.walletRupees - FEE - ENERGY));
});

test("5. the owner sees the completed session and is paid the fee plus the energy, once", async ({ page }) => {
  await logIn(page, SEED.owner);
  await ownerBookingDetail(page);
  await expect(page.getByText(new RegExp(`Completed\\. ${KWH} kWh delivered`))).toBeVisible();
  await expect(page.getByText(`You earned ${rupees(FEE + ENERGY)}`).first()).toBeVisible();

  await page.goto("/owner/wallet");
  await expect(page.getByText("Earnings balance").locator("xpath=following-sibling::p[1]")).toHaveText(rupees(FEE + ENERGY));
});
