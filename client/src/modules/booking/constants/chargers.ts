export type ChargerCurrent = "AC" | "DC";

/**
 * AC or DC for a charger. Type 1 and Type 2 are AC; CCS, CHAdeMO and Tesla are DC. GB/T comes in both, so it
 * goes by power: above 22 kW is DC. Matches the server.
 */
export const chargerCurrent = (connectorType: string, powerKw?: number): ChargerCurrent => {
  if (connectorType === "Type 1" || connectorType === "Type 2") return "AC";
  if (connectorType === "GB/T") return powerKw !== undefined && powerKw <= 22 ? "AC" : "DC";
  return "DC";
};

/** "Charger 2 · CCS2 · 50 kW · DC" */
export const chargerLabel = (index: number, c: { type: string; powerKw?: number }): string =>
  `Charger ${index + 1} · ${c.type}${c.powerKw !== undefined ? ` · ${c.powerKw} kW` : ""} · ${chargerCurrent(c.type, c.powerKw)}`;
