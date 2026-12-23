import type { ProviderType } from "../services/station.service";

/** Provider type as the owner and the admin see it. */
export const PROVIDER_LABEL: Record<ProviderType, string> = { house_owner: "House owner", station_owner: "Station owner" };
