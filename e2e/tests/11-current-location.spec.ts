import { expect, logIn, SEED, test } from "../support/fixtures";

test("driver can pick current location by typing in the map search", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 10.0, longitude: 76.3 });
  await logIn(page, SEED.driver);
  const search = page.getByLabel("Search for a place");
  for (const typed of ["cu", "location"]) {
    await search.fill(typed);
    // click() fails if another element covers the option, so this also checks it is really reachable.
    await page.getByRole("button", { name: /current location/i }).click({ position: { x: 24, y: 12 } });
    await expect(search).toHaveValue("Current location");
    await search.fill("");
  }
});
