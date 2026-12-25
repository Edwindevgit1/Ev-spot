import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";

@Injectable()
export class HealthService {
  constructor(private readonly database: DatabaseService) {}

  /** True when the database answers. */
  async isDatabaseUp(): Promise<boolean> {
    return await this.database.isUp();
  }
}
