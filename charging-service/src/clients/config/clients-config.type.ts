export type ClientsConfig = {
  /** Who the signed-in account is. */
  userServiceUrl: string;
  /** Who is on a charger, and where the measured energy goes. */
  bookingServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
