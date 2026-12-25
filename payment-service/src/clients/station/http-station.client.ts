import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { STATION_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { StationClient, type StationsOverview } from "./station.client";

@Injectable()
export class HttpStationClient extends StationClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { stationServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient((operation) => stationServiceUrl + STATION_ROUTES.operation(operation), internalServiceKey);
  }

  overview(recentLimit: number): Promise<StationsOverview> {
    return this.operations.ask("stations.overview", recentLimit);
  }
}
