import { expect, logIn, SEED, test } from "../support/fixtures";

/*
 * The trip's start can be set by tapping the map: "Pick on map" in the start settings, then one tap on the map.
 */
test("driver sets the trip start by tapping the map", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 9.97, longitude: 76.27 });
  await logIn(page, SEED.driver);

  const startCard = page.getByLabel("Trip start");
  await expect(startCard).toContainText("Your current location");
  await startCard.getByRole("button", { name: "Change" }).click();
  await startCard.getByRole("button", { name: "Pick on map" }).click();
  await expect(startCard).toContainText("Tap the map where the trip should start.");

  const map = page.getByRole("region", { name: "Map" }).first();
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);

  await expect(startCard).toContainText(/Point on map \(\d+\.\d+, \d+\.\d+\)/);
});
