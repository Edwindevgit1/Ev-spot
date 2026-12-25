import { Injectable } from "@nestjs/common";
import { InjectConnection } from "@nestjs/mongoose";
import type { Connection } from "mongoose";

@Injectable()
export class HealthService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** True when the database answers. */
  async isDatabaseUp(): Promise<boolean> {
    try {
      const result = await this.connection.db?.admin().ping({ timeoutMS: 2_000 });
      return result?.ok === 1;
    } catch {
      return false;
    }
  }
}
