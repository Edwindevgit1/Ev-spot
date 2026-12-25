export type ClientsConfig = {
  /** The user service, which owns accounts: every sign-in reads the account there. */
  userServiceUrl: string;
  /** Sends this service's emails. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
