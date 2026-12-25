export type ClientsConfig = {
  /** The station service: which stations can be booked. */
  stationServiceUrl: string;
  /** The wallet service: every balance, and the money of every booking. */
  walletServiceUrl: string;
  /** The payment service: the platform commission. */
  paymentServiceUrl: string;
  /** The subscription service: whether an owner has a live plan. */
  subscriptionServiceUrl: string;
  /** The user service: who the signed-in account is, drivers' cars, and customers' contact details. */
  userServiceUrl: string;
  /** The notification service, which stores and shows notices. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
