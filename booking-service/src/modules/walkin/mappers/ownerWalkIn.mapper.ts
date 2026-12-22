import { customerOn } from "../../booking/repositories/customers";
import { walkInAdapter } from "../../payment/energyPayment.adapters";
import type { PayableSession } from "../../payment/energyPayment.service";
import { toCorrectionInfo } from "../../payment/ownerPaymentView";
import type { IStation } from "../../station/station.types";
import type { IOwnerWalkInDetailDTO, IOwnerWalkInRowDTO } from "../dtos/ownerWalkIn.dto";
import type { IWalkIn } from "../models/walkIn.model";

/** The reference the owner and driver both see, e.g. WLK-1A2B3C4D. Built from the id, so it is stable. */
export const walkInReference = (id: string): string => `WLK-${id.slice(-8).toUpperCase()}`;

/** The populated driver on a walk-in (the owner queries populate the account), or nothing when it is not populated. */
type PopulatedDriver = { _id?: { toString(): string }; name?: string; email?: string; phone?: string };

export const toOwnerWalkInRow = (w: IWalkIn): IOwnerWalkInRowDTO => ({
  id: w._id.toString(),
  reference: walkInReference(w._id.toString()),
  status: w.status,
  active: w.active,
  stationId: w.stationId.toString(),
  stationName: w.stationName,
  carLabel: w.carLabel,
  ...(w.chargerId ? { chargerId: w.chargerId } : {}),
  requestedAt: w.requestedAt.toISOString(),
  ...(w.consumedKwh !== undefined ? { consumedKwh: w.consumedKwh } : {}),
  ...(w.consumedPaise !== undefined ? { consumedPaise: w.consumedPaise } : {}),
});

export const toOwnerWalkInDetail = (w: IWalkIn, station: IStation): IOwnerWalkInDetailDTO => {
  const driver: Partial<PopulatedDriver> = customerOn(w) ?? {};
  const iso = (d?: Date) => (d ? d.toISOString() : undefined);
  const id = w._id.toString();
  const estimate = w.energyKwh !== undefined ? Math.round(w.energyKwh * w.tariffPaisePerKwh) : undefined;
  return {
    id,
    reference: walkInReference(id),
    active: w.active,
    status: w.status,
    ...(w.statusNote ? { statusNote: w.statusNote } : {}),
    customer: {
      id: w.userId.toString(),
      name: driver.name ?? w.driverName ?? "",
      ...(driver.phone ? { phone: driver.phone } : {}),
      ...(driver.email ? { email: driver.email } : {}),
    },
    carLabel: w.carLabel,
    vehicle: {
      nickname: w.carLabel.split(" · ")[0]!,
      ...(w.carLabel.includes(" · ") ? { registrationNumber: w.carLabel.split(" · ")[1]! } : {}),
      connectorType: w.carConnectorType,
      batteryKwh: w.carBatteryKwh,
    },
    station: {
      id: station._id.toString(),
      name: station.name,
      ...(station.code ? { code: station.code } : {}),
      connectors: station.connectors.map((c) => ({ type: c.type, ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}) })),
    },
    ...(w.chargerId
      ? {
          charger: {
            id: w.chargerId,
            ...(w.chargerType ? { type: w.chargerType } : {}),
            ...(w.chargerConnector ? { connector: w.chargerConnector } : {}),
            ...(w.chargerPowerKw !== undefined ? { powerKw: w.chargerPowerKw } : {}),
          },
        }
      : {}),
    charging: {
      ...(w.socCurrent !== undefined ? { socCurrent: w.socCurrent } : {}),
      ...(w.socTarget !== undefined ? { socTarget: w.socTarget } : {}),
      ...(w.energyKwh !== undefined ? { energyKwh: w.energyKwh } : {}),
      tariffPaisePerKwh: w.tariffPaisePerKwh,
      ...(estimate !== undefined ? { estimatedCostPaise: estimate } : {}),
    },
    energyCorrection: toCorrectionInfo(walkInAdapter, w as unknown as PayableSession),
    payment: {
      ...(w.consumedKwh !== undefined ? { consumedKwh: w.consumedKwh } : {}),
      ...(w.consumedPaise !== undefined ? { consumedPaise: w.consumedPaise } : {}),
      paid: w.status === "completed",
      ...(w.ownerEarnedPaise !== undefined ? { ownerEarnedPaise: w.ownerEarnedPaise } : {}),
    },
    timeline: {
      requestedAt: w.requestedAt.toISOString(),
      acceptedAt: iso(w.acceptedAt),
      startedAt: iso(w.startedAt),
      finishedAt: iso(w.finishedAt),
      completedAt: iso(w.completedAt),
      rejectedAt: iso(w.rejectedAt),
      cancelledAt: iso(w.cancelledAt),
    },
  };
};
