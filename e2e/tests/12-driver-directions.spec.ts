import { expect, logIn, openStationOnMap, SEED, test } from "../support/fixtures";

/*
 * The driver's trip from the map: the start defaults to their current location, they can type another start, they search a
 * charger by name, see how far it is, and "Get directions" opens Google Maps from that start to the charger.
 */
const HERE = { latitude: 9.97, longitude: 76.27 };

test("driver searches a charger, sees its distance and gets directions from the start", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(HERE);
  await logIn(page, SEED.driver);
  await openStationOnMap(page, SEED.approvedStation);

  // The start defaults to the current location.
  await expect(page.getByLabel("Trip start")).toContainText("Your current location");

  // Searching the charger's name lists it, and choosing it shows the distance and the trip.
  const search = page.getByRole("textbox", { name: "Search for a place" });
  await search.fill(SEED.approvedStation.name.slice(0, 12));
  await search.press("Enter");
  await page.getByRole("button", { name: new RegExp(SEED.approvedStation.name) }).click();
  const card = page.getByLabel(`Charging station ${SEED.approvedStation.name}`);
  // The distance is worked out only when the driver asks for it.
  await expect(card).not.toContainText(/from the start/);
  await card.getByRole("button", { name: "Get distance" }).click();
  await expect(card).toContainText(/km · .* from the start/);

  // Get directions opens Google Maps from the start to the charger.
  const directions = card.getByRole("link", { name: /Get directions/ });
  const href = (await directions.getAttribute("href")) ?? "";
  expect(href).toContain(`origin=${HERE.latitude},${HERE.longitude}`);
  expect(href).toContain(`destination=${SEED.approvedStation.latitude},${SEED.approvedStation.longitude}`);
});
