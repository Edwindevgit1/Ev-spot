import { expect, isolateFromInternet, logIn, SEED, test } from "../support/fixtures";

/*
 * An admin: signs in on the admin portal, opens the dashboard, reviews stations waiting for approval (approving one,
 * rejecting another with a note the owner then sees), manages a user's access, and sets a subscription plan's price.
 */
test.describe.configure({ mode: "serial" });

test("the admin signs in on the admin portal and sees the dashboard", async ({ page }) => {
  await logIn(page, SEED.admin, { admin: true });
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
});

test("the driver and owner login does not let an admin in", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(SEED.admin.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(SEED.admin.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("the admin reviews the station queue and approves a station", async ({ page }) => {
  await logIn(page, SEED.admin, { admin: true });
  await page.goto("/admin/stations");
  await expect(page.getByRole("heading", { name: "Station reviews" })).toBeVisible();

  await page.getByRole("link", { name: new RegExp(SEED.pendingStation.name) }).click();
  await expect(page.getByRole("heading", { name: SEED.pendingStation.name })).toBeVisible();
  await expect(page.getByText("Awaiting review").first()).toBeVisible();

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("the admin rejects a station only with a note for the owner", async ({ page }) => {
  await logIn(page, SEED.admin, { admin: true });
  await page.goto("/admin/stations");
  await page.getByRole("link", { name: new RegExp(SEED.secondPendingStation.name) }).click();
  // Wait for the detail page: the list has its own Reject buttons, which must not be the ones clicked.
  await expect(page.getByRole("heading", { name: SEED.secondPendingStation.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to station reviews" })).toBeVisible();

  await page.getByRole("button", { name: "Reject", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  // The decision cannot be sent without a note.
  await expect(dialog.getByRole("button", { name: "Reject", exact: true })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Note for the owner" }).fill("The address does not match the map location.");
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();

  await expect(page.getByText("Rejected", { exact: true }).first()).toBeVisible();
});

test("the owner sees both decisions on their stations, with the admin's note", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.getByRole("button", { name: /My stations/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: SEED.pendingStation.name })).toContainText("Approved");
  const rejected = page.getByRole("listitem").filter({ hasText: SEED.secondPendingStation.name });
  await expect(rejected).toContainText("Rejected");
  await expect(rejected).toContainText("The address does not match the map location.");
});

test("the admin blocks a driver, who can no longer sign in, then unblocks them", async ({ page, browser }) => {
  await logIn(page, SEED.admin, { admin: true });
  await page.goto("/admin/users");
  await page.getByLabel("Search by name, email or phone").fill(SEED.driver.email);
  const row = page.getByRole("listitem").filter({ hasText: SEED.driver.email });
  await expect(row).toHaveCount(1);

  await row.getByRole("button", { name: "Block", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Block", exact: true }).click();
  await expect(row.getByRole("button", { name: "Unblock", exact: true })).toBeVisible();

  // In a separate browser, the blocked driver is refused.
  const driverContext = await browser.newContext();
  await isolateFromInternet(driverContext);
  const driverPage = await driverContext.newPage();
  await driverPage.goto("/login");
  await driverPage.getByRole("textbox", { name: "Email", exact: true }).fill(SEED.driver.email);
  await driverPage.getByRole("textbox", { name: "Password", exact: true }).fill(SEED.driver.password);
  await driverPage.getByRole("button", { name: "Log in" }).click();
  await expect(driverPage).toHaveURL(/\/login$/);
  await expect(driverPage.getByText(/blocked/i).first()).toBeVisible();
  await driverContext.close();

  await row.getByRole("button", { name: "Unblock", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unblock", exact: true }).click();
  await expect(row.getByRole("button", { name: "Block", exact: true })).toBeVisible();
});

test("the admin opens a user's details", async ({ page }) => {
  await logIn(page, SEED.admin, { admin: true });
  await page.goto("/admin/users");
  await page.getByLabel("Search by name, email or phone").fill(SEED.driver.email);
  await page.getByRole("link", { name: new RegExp(SEED.driver.name) }).click();
  await expect(page.getByRole("heading", { name: SEED.driver.name })).toBeVisible();
  await expect(page.getByText(SEED.driver.email).first()).toBeVisible();
});

test("the admin prices the fixed subscription plan and makes it available to owners", async ({ page }) => {
  await logIn(page, SEED.admin, { admin: true });
  await page.goto("/admin/subscriptions");
  await expect(page.getByRole("heading", { name: "Subscriptions" })).toBeVisible();

  // The fixed plan's own card: the smallest block holding both its heading and its on/off switch.
  const fixedPlan = page
    .locator("div")
    .filter({ has: page.getByRole("heading", { name: "Fixed monthly plan" }) })
    .filter({ has: page.getByRole("switch") })
    .last();
  const enabled = fixedPlan.getByRole("switch");
  // A plan with no price cannot be offered.
  await expect(enabled).toBeDisabled();

  await fixedPlan.getByRole("textbox", { name: "Monthly amount (₹)" }).fill("499");
  await fixedPlan.getByRole("button", { name: "Save price" }).click();
  await expect(enabled).toBeEnabled();
  await enabled.click();
  await expect(enabled).toHaveAttribute("aria-checked", "true");
});

test("the owner now sees the fixed plan at the admin's price", async ({ page }) => {
  await logIn(page, SEED.owner);
  await page.goto("/owner/subscription");
  await expect(page.getByText("₹499.00").first()).toBeVisible();
});

test("drivers and owners are kept out of the admin area", async ({ page }) => {
  await logIn(page, SEED.driver);
  await page.goto("/admin/users");
  await expect(page).toHaveURL(/\/admin\/login$/);
});
