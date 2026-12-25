import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { STATION_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import type { IStation } from "./station";
import { StationClient } from "./station.client";

/** Adds the `id` string a stored document has. */
const withId = (station: IStation): IStation => ({ ...station, id: station._id.toString() });

@Injectable()
export class HttpStationClient extends StationClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { stationServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient("station service", (operation) => stationServiceUrl + STATION_ROUTES.operation(operation), internalServiceKey);
  }

  async findApprovedById(stationId: string): Promise<IStation | null> {
    const station = await this.operations.call<IStation | null>("stations.findApprovedById", stationId);
    return station ? withId(station) : null;
  }

  async findApprovedByIds(stationIds: string[]): Promise<IStation[]> {
    return (await this.operations.call<IStation[]>("stations.findApprovedByIds", stationIds)).map(withId);
  }

  async findByOwner(ownerId: string): Promise<IStation[]> {
    return (await this.operations.call<IStation[]>("stations.findByOwner", ownerId)).map(withId);
  }
}
