import { type CanActivate, Injectable } from "@nestjs/common";
import { ImportGateService } from "./import-gate.service";

/** For endpoints that read or change plan payments. One that takes a body asks the service itself, once the body is checked. */
@Injectable()
export class ImportGateGuard implements CanActivate {
  constructor(private readonly importGateService: ImportGateService) {}

  async canActivate(): Promise<boolean> {
    await this.importGateService.assertReady();
    return true;
  }
}
