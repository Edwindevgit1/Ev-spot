/**
 * The accounts and stations the E2E API server seeds (server/src/test/e2eServer.ts, E2E_SEED). Keep the two in step.
 * Test-only credentials for a throwaway database; nothing here is real.
 */
export const SEED = {
  admin: { name: "E2E Admin", email: "admin@evspot-e2e.test", password: "e2e admin pass 1" },
  owner: { name: "E2E Owner", email: "owner@evspot-e2e.test", password: "e2e owner pass 1" },
  driver: { name: "E2E Driver", email: "driver@evspot-e2e.test", password: "e2e driver pass 1", walletRupees: 1000 },
  secondDriver: { name: "E2E Second Driver", email: "driver2@evspot-e2e.test", password: "e2e driver pass 2", walletRupees: 1000 },
  emptyWalletDriver: { name: "E2E Empty Wallet Driver", email: "driver3@evspot-e2e.test", password: "e2e driver pass 3", walletRupees: 0 },
  car: { nickname: "E2E Nexon", connectorType: "CCS2", batteryKwh: 40 },
  approvedStation: { name: "E2E Marine Drive Hub", code: "EVS-990001", latitude: 9.9816, longitude: 76.2791, tariffRupees: 12 },
  pendingStation: { name: "E2E Fort Kochi Point", code: "EVS-990002" },
  secondPendingStation: { name: "E2E Kakkanad Plaza", code: "EVS-990003" },
} as const;

export const API_URL = "http://localhost:4101";
