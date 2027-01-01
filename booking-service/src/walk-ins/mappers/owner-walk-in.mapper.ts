import type { IStation } from "../../clients/station/station";
import { customerOn, type ICustomer } from "../../clients/user/customer";
import type { PayableSession } from "../../energy-payments/domain/payable-session";
import { toCorrectionInfo } from "../../energy-payments/owner-payment-view";
import { walkInRules } from "../../energy-payments/session-rules";
import type { IWalkIn } from "../domain/walk-in";
import type { OwnerWalkInDetailDto, OwnerWalkInRowDto } from "../dto/owner-walk-in.dto";

/** The reference the owner and driver both see, e.g. WLK-1A2B3C4D. Built from the id, so it is stable. */
export const walkInReference = (id: string): string => `WLK-${id.slice(-8).toUpperCase()}`;

export const toOwnerWalkInRow = (w: IWalkIn): OwnerWalkInRowDto => ({
  id: w._id.toString(),
  reference: walkInReference(w._id.toString()),
  status: w.status,
  ...(w.queuePosition !== undefined ? { queuePosition: w.queuePosition } : {}),
  active: w.active,
  stationId: w.stationId.toString(),
  stationName: w.stationName,
  carLabel: w.carLabel,
  ...(w.chargerId ? { chargerId: w.chargerId } : {}),
  requestedAt: w.requestedAt.toISOString(),
  ...(w.consumedKwh !== undefined ? { consumedKwh: w.consumedKwh } : {}),
  ...(w.consumedPaise !== undefined ? { consumedPaise: w.consumedPaise } : {}),
});

export const toOwnerWalkInDetail = (w: IWalkIn, station: IStation): OwnerWalkInDetailDto => {
  const driver: Partial<ICustomer> = customerOn(w) ?? {};
  const iso = (d?: Date) => (d ? d.toISOString() : undefined);
  const id = w._id.toString();
  const estimate = w.energyKwh !== undefined ? Math.round(w.energyKwh * w.tariffPaisePerKwh) : undefined;
  return {
    id,
    reference: walkInReference(id),
    active: w.active,
    status: w.status,
    ...(w.stopBy ? { stopBy: w.stopBy.toISOString() } : {}),
    ...(w.queuePosition !== undefined ? { queuePosition: w.queuePosition } : {}),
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
    energyCorrection: toCorrectionInfo(walkInRules, w as unknown as PayableSession),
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
