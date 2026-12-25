export type ClientsConfig = {
  /** Ends sessions, and says whether an account has a password. */
  authServiceUrl: string;
  /** Tells people about changes to their account. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
