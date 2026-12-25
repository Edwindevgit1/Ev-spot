export type ClientsConfig = {
  /** Who the signed-in account is, and the names of owners and drivers. */
  userServiceUrl: string;
  /** Plans are paid from the owner's wallet, and money is added to it. */
  walletServiceUrl: string;
  /** The plans that are paid for. */
  subscriptionServiceUrl: string;
  /** Stores and shows notices. */
  notificationServiceUrl: string;
  /** What the admin dashboard shows of stations and bookings. */
  stationServiceUrl: string;
  bookingServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
