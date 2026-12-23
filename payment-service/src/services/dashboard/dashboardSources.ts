import { STATION_ROUTES, BOOKING_ROUTES } from "../../constants/routes";
import type { IDashboardAccounts, IDashboardSessions, IDashboardSources, IDashboardStations } from "../../interfaces/service/clients/IDashboardSources";
import { OperationClient } from "../clients/operation.client";
import type { UserServiceClient } from "../clients/userService.client";

export function dashboardSources(users: Pick<UserServiceClient, "overview" | "accounts">, stationUrl: string, bookingUrl: string, serviceKey: string): IDashboardSources {
  const stations = new OperationClient((op) => stationUrl + STATION_ROUTES.operation(op), serviceKey);
  const bookings = new OperationClient((op) => bookingUrl + BOOKING_ROUTES.operation(op), serviceKey);
  return {
    accounts: (newSince): Promise<IDashboardAccounts> => users.overview(newSince),
    stations: (recentLimit) => stations.ask<IDashboardStations>("stations.overview", recentLimit),
    sessions: (since, recentLimit) => bookings.ask<IDashboardSessions>("dashboard.figures", since, recentLimit),
    names: async (userIds) => new Map((await users.accounts(userIds)).map((a) => [a.id, a.name])),
  };
}
