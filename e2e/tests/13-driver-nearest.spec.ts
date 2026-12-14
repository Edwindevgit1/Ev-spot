import { expect, logIn, SEED, test } from "../support/fixtures";

/*
 * "Nearest chargers": the driver asks for the chargers closest to where they are, sees them as a list with distances, and
 * picking one opens that charger on the map.
 */
test("driver lists the nearest chargers from their location and opens one", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 9.97, longitude: 76.27 });
  await logIn(page, SEED.driver);

  await page.getByRole("button", { name: "Nearest chargers", exact: true }).click();
  const list = page.getByRole("region", { name: "Nearest chargers" });
  const seeded = list.getByRole("button", { name: new RegExp(SEED.approvedStation.name) });
  await expect(seeded).toBeVisible();
  await page.screenshot({ path: "/private/tmp/claude-501/s/302051296584/scratchpad/nearest.png" });

  await seeded.click();
  await expect(page.getByLabel(`Charging station ${SEED.approvedStation.name}`)).toBeVisible();
  await expect(list).toHaveCount(0);
});
