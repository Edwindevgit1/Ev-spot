import type { NextResponse } from "next/server";
import { MAP_MESSAGES, NEARBY_MESSAGES, STATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IRouteResponseDTO } from "@/dtos/map.dto";
import type { IPublicStationDTO } from "@/dtos/station.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IRoutingService } from "@/interfaces/service/map/IRoutingService";
import { toPublicStationDTO } from "@/mappers/station.mapper";
import type { StationDirectory } from "@/services/directory/stationDirectory";
import type { NearbyStationsService } from "@/services/map/nearbyStations.service";
import { parseQuery } from "@/utils/parseQuery";
import { ResponseHelper } from "@/utils/ResponseHelper";
import { bboxQuery, nearbyQuery, routeQuery } from "@/validations/map.validations";

/** The most stations one box answers, so a large box does not load the whole table. */
const BOX_LIMIT = 500;

/** The map's data: stations in view, routes, and the chargers nearest a driver for one of their cars. */
export class MapController {
  constructor(
    private _directory: Pick<StationDirectory, "findApprovedInBox">,
    private _routing: IRoutingService,
    private _nearby: NearbyStationsService,
  ) {}

  stations = async (req: IHttpRequest): Promise<NextResponse> => {
    const { bbox } = parseQuery(bboxQuery, req.query);
    const stations = await this._directory.findApprovedInBox(bbox, BOX_LIMIT);
    return ResponseHelper.success<IPublicStationDTO[]>(StatusCode.OK, STATION_MESSAGES.FETCHED, stations.map(toPublicStationDTO));
  };

  route = async (req: IHttpRequest): Promise<NextResponse> => {
    const { from, to, mode } = parseQuery(routeQuery, req.query);
    return ResponseHelper.success<IRouteResponseDTO>(StatusCode.OK, MAP_MESSAGES.ROUTE_FOUND, await this._routing.getRoute(from, to, mode));
  };

  nearby = async (req: IHttpRequest): Promise<NextResponse> => {
    const { lat, lng } = parseQuery(nearbyQuery, req.query);
    const { stations, limit, truncated } = await this._nearby.forCar(req.user!.userId, req.params.id!, lat, lng);
    return ResponseHelper.success(StatusCode.OK, NEARBY_MESSAGES.FETCHED, {
      limit,
      truncated,
      stations: stations.map((f) => ({
        station: toPublicStationDTO(f.station),
        distanceKm: Math.round(f.distanceKm * 10) / 10,
        ...(f.connectorPowerKw !== undefined ? { connectorPowerKw: f.connectorPowerKw } : {}),
      })),
    });
  };
}
