import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation } from "../models/station.model.js";
import type { IPublicStationDTO } from "../dtos/station.dto.js";

/** Controllers never return Mongoose documents. Only these fields leave the server. */
/** What a driver's map gets. No owner, no review details. */
export const toPublicStationDTO = (s: IStation): IPublicStationDTO => ({
  id: s._id.toString(),
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: s.connectors.map((c) => ({ type: c.type, ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}) })),
  tariffPaisePerKwh: s.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
  status: s.status,
});
