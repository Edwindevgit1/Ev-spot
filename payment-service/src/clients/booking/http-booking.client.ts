import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { BOOKING_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { BookingClient, type SessionsOverview } from "./booking.client";

@Injectable()
export class HttpBookingClient extends BookingClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { bookingServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient((operation) => bookingServiceUrl + BOOKING_ROUTES.operation(operation), internalServiceKey);
  }

  overview(since: Date, recentLimit: number): Promise<SessionsOverview> {
    return this.operations.ask("dashboard.figures", since, recentLimit);
  }
}
