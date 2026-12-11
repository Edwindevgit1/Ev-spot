import type { Page } from "@playwright/test";
import { expect, isolateFromInternet, logIn, openStationOnMap, SEED, test, tomorrowIst } from "../support/fixtures";

/*
 * The existing booking and walk-in screens on their own, after the assistant's booking flow was added (Phase 5g regression).
 * Nothing here goes through the assistant: the driver uses the map's booking dialog and walk-in button, the owner the owner
 * pages. Together with 04-charging (book, confirm, charge, pay), these cover the owner rejecting a booking, the driver
 * cancelling one, and a walk-in from request to payment, with the wallet checked at each step. Real client, API and database.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ actionTimeout: 30_000 });

const S = SEED.approvedStation;
const D = SEED.secondDriver;
const FEE = 30;

async function walletRupees(page: Page): Promise<number> {
  return (await (await page.request.get("/api/wallet")).json()).data.balancePaise / 100;
}
async function bookingAt(page: Page, istHour: number) {
  const list = (await (await page.request.get("/api/bookings")).json()).data.bookings as { id: string; status: string; reference: string; startsAt: string; stationName: string }[];
  const at = new Date(`${tomorrowIst()}T${String(istHour).padStart(2, "0")}:00:00+05:30`).getTime();
  return list.find((b) => b.stationName === S.name && new Date(b.startsAt).getTime() === at);
}

/** Books tomorrow's slot with the map's own booking dialog (unchanged by the assistant). */
async function bookWithDialog(page: Page, slot: string) {
  await openStationOnMap(page, S);
  await page.getByRole("button", { name: "Book a slot" }).click();
  const dialog = page.getByRole("dialog", { name: S.name });
  await dialog.locator("#booking-soc-current").fill("20");
  await dialog.locator("#booking-soc-target").fill("80");
  await dialog.locator("#booking-date").fill(tomorrowIst());
  await dialog.getByRole("radio", { name: slot }).click();
  await dialog.getByRole("button", { name: `Request ${slot}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Pay and request" }).click();
  await expect(page.getByText(/Slot requested/)).toBeVisible();
}

test("the owner rejects a pending booking with a reason: the driver is refunded the fee and sees the reason", async ({ page, browser }) => {
  await logIn(page, D);
  const before = await walletRupees(page);
  await bookWithDialog(page, "19:00 – 20:00");
  const booking = (await bookingAt(page, 19))!;
  expect(booking.status).toBe("pending");
  expect(await walletRupees(page)).toBe(before - FEE);

  const ownerContext = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(ownerContext);
  const owner = await ownerContext.newPage();
  try {
    await logIn(owner, SEED.owner);
    await owner.goto("/owner/bookings");
    await owner.getByRole("link", { name: `View details of booking ${booking.reference}` }).click();
    await owner.getByRole("button", { name: "Reject booking" }).click();
    const dialog = owner.getByRole("alertdialog");
    await dialog.locator("#reject-reason").fill("The charger is under maintenance that day.");
    await dialog.getByRole("button", { name: "Reject booking" }).click();
    await expect(owner.getByText("Booking rejected. The driver was refunded.")).toBeVisible();
  } finally {
    await ownerContext.close();
  }

  expect((await bookingAt(page, 19))!.status).toBe("rejected");
  expect(await walletRupees(page)).toBe(before);
  await page.goto("/profile/bookings");
  await expect(page.getByRole("listitem").filter({ hasText: booking.reference })).toContainText("The charger is under maintenance that day.");
});

test("the driver cancels a pending booking in My bookings: free, and the fee is back in the wallet", async ({ page }) => {
  await logIn(page, D);
  const before = await walletRupees(page);
  await bookWithDialog(page, "20:00 – 21:00");
  const booking = (await bookingAt(page, 20))!;
  expect(await walletRupees(page)).toBe(before - FEE);

  await page.goto("/profile/bookings");
  const item = page.getByRole("listitem").filter({ hasText: booking.reference });
  await item.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Booking cancelled. The money is back in your wallet.")).toBeVisible();
  expect((await bookingAt(page, 20))!.status).toBe("cancelled");
  expect(await walletRupees(page)).toBe(before);
});

test("a walk-in: the driver asks for a charger, the owner reserves one, charges and completes; the driver pays the energy once", async ({ page, browser }) => {
  const KWH = 10;
  const energy = KWH * S.tariffRupees; // ₹120
  await logIn(page, D);
  const before = await walletRupees(page);
  await openStationOnMap(page, S);
  await page.getByRole("button", { name: "Walk here" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Ask for a charger" }).click();
  await expect(page.getByText("Request sent. The station will check a charger for you.")).toBeVisible();

  const ownerContext = await browser.newContext({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await isolateFromInternet(ownerContext);
  const owner = await ownerContext.newPage();
  try {
    await logIn(owner, SEED.owner);
    await owner.goto("/owner/walk-ins");
    await owner
      .getByRole("link", { name: /View details of walk-in/ })
      .first()
      .click();
    await owner.getByRole("button", { name: "Reserve a charger" }).click();
    await owner.locator("#accept-charger").selectOption({ index: 1 }); // the station's one CCS2 charger
    await owner.getByRole("alertdialog").getByRole("button", { name: "Reserve charger" }).click();
    await owner.locator("#soc-now").fill("20");
    await owner.locator("#soc-target").fill("60");
    await owner.getByRole("button", { name: "Review and start charging" }).click();
    await owner.getByRole("alertdialog").getByRole("button", { name: "Start charging session" }).click();
    await owner.getByRole("button", { name: "Complete charging session" }).click();
    const complete = owner.getByRole("alertdialog");
    await complete.locator("#consumed-kwh").fill(String(KWH));
    await complete.getByRole("button", { name: "Complete and request payment" }).click();
    await expect(owner.getByText(/asked to pay/)).toBeVisible();
  } finally {
    await ownerContext.close();
  }

  // Nothing was taken for a walk-in until the driver pays; then exactly the energy, once.
  expect(await walletRupees(page)).toBe(before);
  await page.goto("/");
  const pay = page.getByRole("button", { name: `Pay ₹${energy.toFixed(2)}` });
  await expect(pay).toBeVisible({ timeout: 30_000 });
  await pay.click();
  await expect(pay).toHaveCount(0, { timeout: 30_000 });
  expect(await walletRupees(page)).toBe(before - energy);
});
