/** Every service behind the gateway, and where it answers in development. */
export const DEV_SERVICE_URLS = {
  auth: "http://localhost:4003",
  user: "http://localhost:4004",
  notification: "http://localhost:4005",
  station: "http://localhost:4006",
  booking: "http://localhost:4007",
  charging: "http://localhost:4008",
  wallet: "http://localhost:4009",
  payment: "http://localhost:4010",
  subscription: "http://localhost:4011",
  chat: "http://localhost:4012",
  agent: "http://localhost:4002",
} as const;

export type ServiceName = keyof typeof DEV_SERVICE_URLS;
export const SERVICE_NAMES = Object.keys(DEV_SERVICE_URLS) as ServiceName[];
/** e.g. "booking" is configured by BOOKING_SERVICE_URL, the same name the services use for each other. */
export const serviceUrlVariable = <N extends ServiceName>(name: N) => `${name.toUpperCase() as Uppercase<N>}_SERVICE_URL` as const;
