import type { IWalkIn } from "../models/walkIn.model.js";
import type { IWalkInDTO } from "../dtos/walkIn.dto.js";
import { toChargingInfo, toPaymentInfo } from "../../payment/sessionStatus.mapper.js";

/** Only these fields leave the server. Controllers never return Mongoose documents. */
export const toWalkInDTO = (w: IWalkIn): IWalkInDTO => {
  const iso = (d?: Date) => (d ? d.toISOString() : undefined);
  return {
    id: w._id.toString(),
    ...(w.clientRequestId ? { clientRequestId: w.clientRequestId } : {}),
    active: w.active,
    status: w.status,
    stationId: w.stationId.toString(),
    stationName: w.stationName,
    ...(w.stationCode ? { stationCode: w.stationCode } : {}),
    carLabel: w.carLabel,
    ...(w.chargerId ? { chargerId: w.chargerId } : {}),
    ...(w.chargerConnector ? { chargerConnector: w.chargerConnector } : {}),
    ...(w.chargerType ? { chargerType: w.chargerType } : {}),
    ...(w.chargerPowerKw !== undefined ? { chargerPowerKw: w.chargerPowerKw } : {}),
    ...(w.socCurrent !== undefined ? { socCurrent: w.socCurrent } : {}),
    ...(w.socTarget !== undefined ? { socTarget: w.socTarget } : {}),
    ...(w.energyKwh !== undefined ? { energyKwh: w.energyKwh } : {}),
    tariffPaisePerKwh: w.tariffPaisePerKwh,
    ...(w.consumedKwh !== undefined ? { consumedKwh: w.consumedKwh } : {}),
    ...(w.consumedPaise !== undefined ? { consumedPaise: w.consumedPaise } : {}),
    ...(w.statusNote ? { statusNote: w.statusNote } : {}),
    requestedAt: w.requestedAt.toISOString(),
    acceptedAt: iso(w.acceptedAt),
    startedAt: iso(w.startedAt),
    finishedAt: iso(w.finishedAt),
    completedAt: iso(w.completedAt),
    rejectedAt: iso(w.rejectedAt),
    cancelledAt: iso(w.cancelledAt),
    payment: toPaymentInfo("walk_in", w),
    charging: toChargingInfo("walk_in", w),
  };
};
