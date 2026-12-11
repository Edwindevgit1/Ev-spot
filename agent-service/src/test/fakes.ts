/* Test doubles shared by the orchestration and conversation tests. */
import { vi } from "vitest";
import { DriverSession } from "../modules/auth/session/DriverSession.js";
import { UpstreamCredentials } from "../modules/auth/session/UpstreamCredentials.js";
import type { ChargerAvailability, IEvSpotApi, NearbyStation, SlotList, StationAvailability, Vehicle } from "../modules/evspot/evspot.api.js";
import { type ILlmProvider, LlmError, type LlmChatRequest, type LlmChatResponse, type LlmToolCall } from "../modules/llm/interfaces/ILlmProvider.js";
import { DRIVER_ID, TOKEN } from "./stubServer.js";

export const CAR_ID = "64b0000000000000000000c1";
export const S1 = "64b0000000000000000000d1";
export const S2 = "64b0000000000000000000d2";
export const S3 = "64b0000000000000000000d3";

export const driverSession = (id = DRIVER_ID) => new DriverSession(id, "user", "Asha", new UpstreamCredentials(id, TOKEN));

/* ---------- a model that plays back scripted responses ---------- */

type Step = Partial<LlmChatResponse> | Error | ((req: LlmChatRequest) => Partial<LlmChatResponse> | Promise<Partial<LlmChatResponse>>);
export const call = (name: string, args: unknown = {}): LlmToolCall => ({ name, arguments: args });
export const says = (content: string): Partial<LlmChatResponse> => ({ content });
export const calls = (...toolCalls: LlmToolCall[]): Partial<LlmChatResponse> => ({ content: "", toolCalls });

export class ScriptedLlm implements ILlmProvider {
  readonly provider = "scripted";
  readonly model = "scripted-model";
  readonly requests: LlmChatRequest[] = [];
  constructor(private _steps: Step[]) {}
  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const step = this._steps.shift();
    if (!step) throw new Error("ScriptedLlm: no more scripted responses");
    if (step instanceof Error) throw step;
    const r = typeof step === "function" ? await step(req) : step;
    return { content: "", toolCalls: [], model: this.model, truncated: false, usage: { promptTokens: 100, replyTokens: 10 }, ...r };
  }
  async health() {
    return { reachable: true, modelAvailable: true, model: this.model };
  }
}
export const llmDown = () => new LlmError("unavailable", "The model server could not be reached.");

/* ---------- EV Spot data ---------- */

export const car: Vehicle = { id: CAR_ID, nickname: "Nexon", registrationNumber: "KL-07-AB-1", batteryKwh: 40, connectorType: "CCS2" };
export const nearbyOf = (id: string, name: string, km: number): NearbyStation => ({
  station: {
    id,
    code: `EVS-${id.slice(-2)}`,
    name,
    address: "Kochi",
    latitude: 9.9 + km / 100,
    longitude: 76.2,
    connectors: [{ type: "CCS2", powerKw: 50 }],
    tariffPaisePerKwh: 1500,
    status: "available",
  },
  distanceKm: km,
  connectorPowerKw: 50,
});
export const availOf = (
  id: string,
  name: string,
  tariff: number,
  status: "available" | "busy" | "offline",
  chargers: { powerKw?: number; fits: boolean; occ: "free" | "in_use" | "reserved" }[],
): StationAvailability => ({
  stationId: id,
  name,
  tariffPaisePerKwh: tariff,
  ownerReportedStatus: status,
  chargers: chargers.map((c, i) => ({
    chargerIndex: i,
    chargerId: `EVS-${id.slice(-2)}-C${i + 1}`,
    connectorType: c.fits ? "CCS2" : "Type 2",
    ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}),
    current: "DC" as const,
    compatibleWithCar: c.fits,
    recordedOccupancy: c.occ,
    ...(c.occ === "in_use" ? { occupancyReason: "walk_in_session" as const } : c.occ === "reserved" ? { occupancyReason: "booking_slot_now" as const } : {}),
  })),
  summary: {
    chargers: chargers.length,
    recordedFree: chargers.filter((c) => c.occ === "free").length,
    compatible: chargers.filter((c) => c.fits).length,
    recordedFreeCompatible: chargers.filter((c) => c.fits && c.occ === "free").length,
  },
});
export const STATIONS: Record<string, { nearby: NearbyStation; avail: StationAvailability }> = {
  [S1]: { nearby: nearbyOf(S1, "Marine Drive Hub", 1.3), avail: availOf(S1, "Marine Drive Hub", 1200, "available", [{ powerKw: 50, fits: true, occ: "in_use" }]) },
  [S2]: {
    nearby: nearbyOf(S2, "Kaloor Budget", 4),
    avail: availOf(S2, "Kaloor Budget", 900, "busy", [
      { powerKw: 30, fits: true, occ: "free" },
      { powerKw: 22, fits: false, occ: "free" },
    ]),
  },
  [S3]: {
    nearby: nearbyOf(S3, "Fort Kochi Fast", 4.2),
    avail: availOf(S3, "Fort Kochi Fast", 1800, "available", [
      { powerKw: 120, fits: true, occ: "free" },
      { powerKw: 60, fits: true, occ: "free" },
    ]),
  },
};
export const availabilityFor = (ids: string[]): ChargerAvailability => ({
  checkedAt: "2026-12-10T05:00:00.000Z",
  physicalAvailability: "not_verified",
  notice: "EV Spot has no live charger telemetry.",
  stations: ids.filter((id) => STATIONS[id]).map((id) => STATIONS[id]!.avail),
  unavailableStationIds: ids.filter((id) => !STATIONS[id]),
});
export const slotsFor = (stationId: string, date: string): SlotList => ({
  stationId,
  date: date === "tomorrow" ? "2026-12-11" : date === "today" ? "2026-12-10" : date,
  timeZone: "Asia/Kolkata",
  slotMinutes: 60,
  checkedAt: "2026-12-10T05:00:00.000Z",
  chargers: [
    {
      chargerIndex: 0,
      chargerId: "EVS-d1-C1",
      connectorType: "CCS2",
      powerKw: 50,
      current: "DC",
      slots: [
        { startsAt: "2026-12-11T09:30:00.000Z", endsAt: "2026-12-11T10:30:00.000Z" },
        { startsAt: "2026-12-11T10:30:00.000Z", endsAt: "2026-12-11T11:30:00.000Z" },
      ],
      excluded: { past: 0, beyondWindow: 0, booked: 14, driverBusy: 0 },
    },
  ],
});

type Mock = ReturnType<typeof vi.fn>;
export function fakeEvSpotApi(over: Partial<Record<keyof IEvSpotApi, Mock>> = {}) {
  const mocks: Record<keyof IEvSpotApi, Mock> = {
    listCars: vi.fn(async () => [car]),
    nearbyStations: vi.fn(async () => ({ limit: 20, truncated: false, stations: [STATIONS[S1]!.nearby, STATIONS[S2]!.nearby, STATIONS[S3]!.nearby] })),
    chargerAvailability: vi.fn(async (_c: unknown, ids: string[]) => availabilityFor(ids)),
    bookingSlots: vi.fn(async (_c: unknown, q: { stationId: string; date: string }) => slotsFor(q.stationId, q.date)),
    drivingRoute: vi.fn(async () => ({ distanceMeters: 2345, durationSeconds: 421 })),
    ...over,
  };
  return { api: mocks as unknown as IEvSpotApi, mocks };
}
