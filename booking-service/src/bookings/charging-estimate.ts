import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation } from "../clients/station/station";

/** E = C × (SOC target − SOC current) ÷ 100: the estimated energy to take the battery from one level to another, to 0.01 kWh. */
export const energyFromSoc = (batteryKwh: number, socCurrent: number, socTarget: number): number => Math.round(batteryKwh * (socTarget - socCurrent)) / 100;

/** The station's price per kWh, in paise. Stations saved before tariffs existed charge the default. */
export const tariffOf = (station: IStation): number => station.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;

/** Whole minutes to deliver this energy at the charger's power. Undefined when the power is not stated. */
export const chargeMinutes = (energyKwh: number, powerKw?: number): number | undefined => (powerKw !== undefined && powerKw > 0 ? Math.ceil((energyKwh / powerKw) * 60) : undefined);

/** Station code plus the charger number, e.g. EVS-000001-C2. */
export const chargerIdFor = (station: IStation, index: number): string => `${station.code ?? station._id.toString().slice(-6).toUpperCase()}-C${index + 1}`;
