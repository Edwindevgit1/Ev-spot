import { emailedCode, expect, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * A new driver's first visit: sign up, verify the email, log in, explore charging stations on the map, look at one,
 * and manage their profile (car and wallet). Each step continues from the one before, as for a real person.
 */
test.describe.configure({ mode: "serial" });

const driver = { name: "Meera Nair", email: `meera.${Date.now()}@evspot-e2e.test`, password: "meera e2e pass 9" };

test("a visitor opens EV Spot, signs up as a driver and verifies the email with the emailed code", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("EV Spot");
  await page.getByRole("link", { name: "Sign up" }).first().click();
  await expect(page).toHaveURL(/\/signup$/);

  // "Driver" is the default account type.
  await expect(page.getByRole("radio", { name: /Driver/ })).toBeChecked();
  await page.getByRole("textbox", { name: "Full Name", exact: true }).fill(driver.name);
  await page.getByRole("textbox", { name: "Email Address", exact: true }).fill(driver.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(driver.password);
  const confirm = page.getByRole("textbox", { name: "Confirm Password", exact: true });
  if (await confirm.isVisible()) await confirm.fill(driver.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/verify-email$/);
  const code = await emailedCode(driver.email);
  // One digit per box, as a person types them. Entering the last digit submits the code.
  for (const [i, digit] of [...code].entries()) await page.getByRole("textbox", { name: `Digit ${i + 1} of 6` }).fill(digit);
  await expect(page).toHaveURL(/\/login$/);
});

test("the wrong password is refused, and the right one signs the new driver in to the map", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(driver.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill("not the password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await logIn(page, driver);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("region", { name: "Map" }).first()).toBeVisible();
});

test("the driver explores the map and opens a charging station's details", async ({ page }) => {
  await logIn(page, driver);
  await openStationOnMap(page, SEED.approvedStation);

  const card = page.getByLabel(`Charging station ${SEED.approvedStation.name}`);
  await expect(card).toContainText(SEED.approvedStation.name);
  await expect(card).toContainText("CCS2");
  await expect(card.getByRole("button", { name: "Book a slot" })).toBeVisible();
  await expect(card.getByRole("link", { name: /Get directions/ })).toHaveAttribute("href", /google\.com\/maps/);
  // A station waiting for admin review is never shown to drivers.
  await expect(page.getByLabel(`Charging station ${SEED.pendingStation.name}`)).toHaveCount(0);
});

test("the driver manages their profile: personal details, a new car and money in the wallet", async ({ page }) => {
  await logIn(page, driver);
  await page.goto("/profile");

  await page.getByRole("button", { name: /Personal information/ }).click();
  await expect(page.getByText(driver.email)).toBeVisible();
  await expect(page.getByText("Driver").first()).toBeVisible();
  await page.getByRole("button", { name: "Back to profile" }).click();

  await page.getByRole("button", { name: /My cars/ }).click();
  await page
    .getByRole("button", { name: /Add (a|your) car/ })
    .first()
    .click();
  await page.getByRole("textbox", { name: "Car name", exact: true }).fill("Meera's Tiago");
  await page.getByRole("textbox", { name: "Registration number", exact: true }).fill("KL-01-MN-4242");
  await page.locator("#car-battery").fill("24");
  await page.locator("#car-connector").selectOption("CCS2");
  await page.getByRole("button", { name: "Add car", exact: true }).click();
  await expect(page.getByText("Meera's Tiago")).toBeVisible();
  await page.getByRole("button", { name: "Back to profile" }).click();

  // Without Razorpay's keys, as on a new development machine: test money. Paying through Razorpay is in 18-razorpay.
  await page.route("**/api/payments/topups", (route) => route.fulfill({ json: { success: true, message: "", data: { enabled: false, testMode: false } } }));
  await page.getByRole("button", { name: /Wallet/ }).click();
  const balance = page.getByText("Wallet balance").locator("xpath=following-sibling::p[1]");
  await expect(balance).toHaveText("₹0.00");
  await page.locator("#topup-amount").fill("500");
  await page.getByRole("button", { name: "Add money" }).last().click();
  await expect(page.getByText("₹500.00 added to your wallet.")).toBeVisible();
  await expect(balance).toHaveText("₹500.00");
});

test("a signed-out visitor cannot open the profile, and is sent to log in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login$/);
});
