/** Connector types a car can charge with. The server checks the same list. */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type CarConnectorType = (typeof CONNECTOR_TYPES)[number];
