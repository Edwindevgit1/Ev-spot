export type ClientsConfig = {
  /** Who the signed-in account is, and the names in the admin's ledger. */
  userServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
