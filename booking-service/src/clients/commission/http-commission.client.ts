import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ObjectId } from "bson";
import type { AllConfigType } from "../../config/config.type";
import { PAYMENT_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { CommissionClient, type CommissionSession, type ICommissionRecord } from "./commission.client";

@Injectable()
export class HttpCommissionClient extends CommissionClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { paymentServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient("payment service", (operation) => paymentServiceUrl + PAYMENT_ROUTES.operation(operation), internalServiceKey);
  }

  split(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null; alreadyProcessed: boolean }> {
    return this.operations.call("commission.split", session, grossPaise);
  }

  decideFor(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null }> {
    return this.operations.call("commission.decideFor", session, grossPaise);
  }

  findFor(sessionId: ObjectId | string): Promise<ICommissionRecord | null> {
    return this.operations.call("commission.findFor", sessionId);
  }

  async markCredited(recordId: ObjectId, walletTransactionId: string | null): Promise<void> {
    await this.operations.call("commission.markCredited", recordId, walletTransactionId);
  }
}
