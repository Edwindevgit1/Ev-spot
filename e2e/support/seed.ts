/**
 * The accounts, cars and stations the end-to-end tests start from, seeded by testServer.ts.
 * Test-only credentials for throwaway databases; nothing here is real.
 */
export const SEED = {
  admin: { name: "E2E Admin", email: "admin@evspot-e2e.test", password: "e2e admin pass 1" },
  owner: { name: "E2E Owner", email: "owner@evspot-e2e.test", password: "e2e owner pass 1", phone: "9876500001" },
  driver: { name: "E2E Driver", email: "driver@evspot-e2e.test", password: "e2e driver pass 1", walletRupees: 1000 },
  /** A second driver, who books through the existing booking dialog (the agent's slot-taken test). */
  secondDriver: { name: "E2E Second Driver", email: "driver2@evspot-e2e.test", password: "e2e driver pass 2", walletRupees: 1000 },
  /** A driver whose wallet is empty, so a booking fee can't be paid (the agent's insufficient-balance test). */
  emptyWalletDriver: { name: "E2E Empty Wallet Driver", email: "driver3@evspot-e2e.test", password: "e2e driver pass 3", walletRupees: 0 },
  /** Every driver has one. */
  car: { nickname: "E2E Nexon", registrationNumber: "KL-07-EE-2026", connectorType: "CCS2", batteryKwh: 40 },
  approvedStation: { name: "E2E Marine Drive Hub", code: "EVS-990001", address: "Marine Drive, Kochi, Kerala", latitude: 9.9816, longitude: 76.2791, tariffRupees: 12 },
  pendingStation: { name: "E2E Fort Kochi Point", code: "EVS-990002", address: "Beach Road, Fort Kochi, Kerala", latitude: 9.9658, longitude: 76.2421 },
  secondPendingStation: { name: "E2E Kakkanad Plaza", code: "EVS-990003", address: "Infopark Road, Kakkanad, Kerala", latitude: 10.0159, longitude: 76.3419 },
} as const;

export const API_URL = "http://localhost:4101";
