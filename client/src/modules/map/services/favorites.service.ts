import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { Station } from "../../../lib/map/map.types";
import { isValidStation, toStation, type StationDto } from "../../../lib/map/stations";

/** The signed-in driver's saved stations: every saved id, and the details of those still bookable, newest first. */
export interface FavoriteList {
  stationIds: string[];
  stations: Station[];
}

export const listFavorites = async (): Promise<FavoriteList> => {
  const res = await api.get<ApiEnvelope<{ stationIds: string[]; stations: StationDto[] }>>(API_ROUTES.FAVORITES);
  const data = res.data.data!;
  return { stationIds: data.stationIds, stations: data.stations.filter(isValidStation).map(toStation) };
};

export const addFavoriteStation = async (stationId: string): Promise<void> => {
  await api.put(API_ROUTES.favoriteStation(stationId));
};

export const removeFavoriteStation = async (stationId: string): Promise<void> => {
  await api.delete(API_ROUTES.favoriteStation(stationId));
};
