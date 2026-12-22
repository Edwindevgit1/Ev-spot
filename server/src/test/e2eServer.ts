/*
 * The API server for the Playwright end-to-end tests (../e2e). Started by Playwright; not part of the app or its build.
 *
 * - Runs the real, unchanged Express app (src/app.ts) on port 4101, against a throwaway local MongoDB database.
 * - NODE_ENV=test: rate limits are off, and wallet top-ups and subscription
 *   payments run in their built-in test mode. No real money and no real payment gateway are involved.
 * - Seeds known test accounts and stations (see E2E_SEED, mirrored in e2e/support/seed.ts).
 * - Seeds the accounts in all three places an account lives (e2eAccounts.ts): the user service's and the auth service's
 *   throwaway databases, and this server's copy.
 * - Runs a mail server on port 4106 that the auth service sends its emails to. Nothing goes any further.
 * - Adds two test-only routes in front of the app, never inside it:
 *     GET  /__e2e/last-code?email=...  the 6-digit code the auth service emailed to that address
 *     POST /__e2e/reset                empty the database and seed it again
 */
process.env.NODE_ENV = "test";
process.env.PAYMENTS_SIMULATED = "true";
process.env.PORT = process.env.E2E_API_PORT ?? "4101";
process.env.MONGODB_URI = process.env.E2E_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_e2e_test";
process.env.JWT_ACCESS_SECRET = "e2e-only-secret-e2e-only-secret-e2e-only";
process.env.CLIENT_URL = process.env.E2E_WEB_URL ?? "http://localhost:5273";
// The seed hashes the test passwords with the lowest bcrypt cost.
process.env.BCRYPT_SALT_ROUNDS = "4";
process.env.LOG_LEVEL ??= "warn";
// Never reach out to real third parties from the test server, whatever server/.env says.
process.env.NOTIFICATION_SERVICE_URL = process.env.E2E_NOTIFICATION_URL ?? "http://localhost:4108";
// The development key, on every service, whatever server/.env says.
process.env.INTERNAL_SERVICE_KEY = "";
process.env.PAYMENT_GATEWAY_SECRET = "e2e-payment-gateway-test-secret";

const { assertTestDatabase } = await import("./testDatabase.js");
assertTestDatabase(process.env.MONGODB_URI);

const { default: express } = await import("express");
const { default: mongoose } = await import("mongoose");
const { default: App } = await import("../app.js");
const { env } = await import("../shared/config/env.js");
const { MailSink } = await import("./mailSink.js");
const { notificationService } = await import("../shared/config/dependencies.js");
const { NotificationRelay } = await import("../modules/user/jobs/notificationRelay.js");
const { User } = await import("../modules/auth/models/user/user.model.js");
const { E2EAccounts } = await import("./e2eAccounts.js");
const { Car } = await import("../modules/car/models/car.model.js");
const { Station } = await import("../modules/station/models/station.model.js");
const { WalletRepository } = await import("../modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../modules/wallet/services/wallet.service.js");

/** Known test data. The e2e tests read the same values from e2e/support/seed.ts. */
export const E2E_SEED = {
  admin: { name: "E2E Admin", email: "admin@evspot-e2e.test", password: "e2e admin pass 1" },
  owner: { name: "E2E Owner", email: "owner@evspot-e2e.test", password: "e2e owner pass 1", phone: "9876500001" },
  driver: { name: "E2E Driver", email: "driver@evspot-e2e.test", password: "e2e driver pass 1", walletRupees: 1000 },
  /** A second driver, who books through the existing booking dialog (the agent's slot-taken test). */
  secondDriver: { name: "E2E Second Driver", email: "driver2@evspot-e2e.test", password: "e2e driver pass 2", walletRupees: 1000 },
  /** A driver whose wallet is empty, so a booking fee can't be paid (the agent's insufficient-balance test). */
  emptyWalletDriver: { name: "E2E Empty Wallet Driver", email: "driver3@evspot-e2e.test", password: "e2e driver pass 3", walletRupees: 0 },
  car: { nickname: "E2E Nexon", registrationNumber: "KL-07-EE-2026", batteryKwh: 40, connectorType: "CCS2" as const },
  approvedStation: { name: "E2E Marine Drive Hub", address: "Marine Drive, Kochi, Kerala", latitude: 9.9816, longitude: 76.2791, tariffPaisePerKwh: 1200 },
  pendingStation: { name: "E2E Fort Kochi Point", address: "Beach Road, Fort Kochi, Kerala", latitude: 9.9658, longitude: 76.2421 },
  secondPendingStation: { name: "E2E Kakkanad Plaza", address: "Infopark Road, Kakkanad, Kerala", latitude: 10.0159, longitude: 76.3419 },
};

const accounts = new E2EAccounts(
  process.env.E2E_USER_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_user_e2e_test",
  process.env.E2E_AUTH_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_auth_e2e_test",
  process.env.E2E_NOTIFICATION_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_notification_e2e_test",
  process.env.E2E_STATION_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_station_e2e_test",
  process.env.E2E_BOOKING_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_booking_e2e_test",
  process.env.E2E_CHARGING_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_charging_e2e_test",
  env.BCRYPT_SALT_ROUNDS,
);

/** One test account in all three services: the user service's record, the auth service's password, and this server's copy. */
async function account(a: import("./e2eAccounts.js").SeedAccount) {
  const _id = await accounts.create(a);
  return await User.create({
    _id,
    name: a.name,
    email: a.email,
    ...(a.phone ? { phone: a.phone } : {}),
    role: a.role,
    ...(a.ownerStatus ? { ownerStatus: a.ownerStatus } : {}),
    emailVerified: true,
    syncVersion: 1,
  });
}

/** One station in the station service's database and, under the same id, in this server's copy. */
async function station(data: Record<string, unknown>): Promise<void> {
  const _id = new mongoose.Types.ObjectId();
  await accounts.createStation({ _id, ...data });
  await Station.create({ _id, ...data, syncVersion: 1 });
}

async function seed(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  await accounts.reset();
  const { admin, owner, driver, secondDriver, emptyWalletDriver, car, approvedStation, pendingStation, secondPendingStation } = E2E_SEED;

  await account({ ...admin, role: "admin" });
  const ownerDoc = await account({ ...owner, role: "owner", ownerStatus: "approved" });
  const driverDoc = await account({ ...driver, role: "user" });

  // The seeded owner has a live fixed plan, so their stations are on the map and bookable, as for a paying owner.
  const { OwnerSubscription } = await import("../modules/subscription/models/subscription.model.js");
  const DAY = 24 * 60 * 60 * 1000;
  await OwnerSubscription.create({
    ownerId: ownerDoc._id,
    planType: "fixed",
    status: "active",
    pricing: { planVersion: 1, monthlyAmountPaise: 50_000 },
    paymentStatus: "paid",
    renewalStatus: "scheduled",
    startDate: new Date(Date.now() - DAY),
    expiryDate: new Date(Date.now() + 365 * DAY),
  });

  await Car.create({ userId: driverDoc._id, ...car });
  // Through the real wallet service, in its test top-up mode.
  await new WalletService(new WalletRepository(), true).topUp(driverDoc._id.toString(), driver.walletRupees);
  for (const extra of [secondDriver, emptyWalletDriver]) {
    const doc = await account({ name: extra.name, email: extra.email, password: extra.password, role: "user" });
    await Car.create({ userId: doc._id, ...car });
    if (extra.walletRupees > 0) await new WalletService(new WalletRepository(), true).topUp(doc._id.toString(), extra.walletRupees);
  }

  await station({
    ...approvedStation,
    code: "EVS-990001",
    ownerId: ownerDoc._id,
    connectors: [{ type: "CCS2", powerKw: 50 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    reviewedAt: new Date(),
    reviewHistory: [{ decision: "approved", note: "", reviewedAt: new Date() }],
  });
  await station({
    ...pendingStation,
    code: "EVS-990002",
    ownerId: ownerDoc._id,
    connectors: [{ type: "Type 2", powerKw: 22 }],
    providerType: "house_owner",
    reviewStatus: "pending",
  });
  await station({
    ...secondPendingStation,
    code: "EVS-990003",
    ownerId: ownerDoc._id,
    connectors: [{ type: "CCS2", powerKw: 30 }],
    providerType: "station_owner",
    reviewStatus: "pending",
  });
}

await mongoose.connect(env.MONGODB_URI);
await accounts.connect();
await seed();

// Notices that did not reach the notification service at once are sent again, as in server.ts.
new NotificationRelay(notificationService, { info: () => undefined, warn: () => undefined, error: console.error }, 1_000).start();

const mail = new MailSink();
await mail.listen(Number(process.env.E2E_SMTP_PORT ?? 4106));

const server = express();
server.get("/__e2e/last-code", (req, res) => {
  const email = String(req.query.email ?? "");
  const code = mail.codeFor(email);
  if (!code) return res.status(404).json({ success: false, message: `No code was emailed to ${email}.` });
  res.json({ success: true, data: { code } });
});
server.post("/__e2e/reset", async (_req, res) => {
  await seed();
  res.json({ success: true });
});
server.use(new App().app);

const http = server.listen(env.PORT, () => console.log(`[e2e] API on http://localhost:${env.PORT}, database ${mongoose.connection.name}`));

const shutdown = async () => {
  http.close();
  mail.close();
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await accounts.reset().catch(() => undefined);
  await accounts.close().catch(() => undefined);
  await mongoose.disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
