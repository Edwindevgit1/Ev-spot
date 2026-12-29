/*
 * A pretend charger, for trying the whole flow without hardware: it reports a start, meter readings and a stop to the
 * charging service the way a real charger (or the adapter in front of one) would.
 */
import { CHARGER_KEY_HEADER } from "../constants/routes";
import type { ChargingRecordDto } from "../charging/dto/charging-record.dto";

export interface SimulationOptions {
  url: string;
  key: string;
  /** Energy to deliver. */
  kwh: number;
  /** How many readings to send on the way. */
  steps: number;
  /** Seconds between readings. */
  intervalSeconds: number;
  /** The battery at the start, and its size, to report a rising state of charge. */
  socPercent?: number;
  batteryKwh?: number;
  /** The meter's running total before the session, in watt-hours. */
  meterStartWh?: number;
  log?: (line: string) => void;
  /** Ends the session early, with what has been delivered. */
  signal?: AbortSignal;
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });

/** The record as the charging service holds it after the stop. Throws with the service's message when it refuses. */
export async function simulate(o: SimulationOptions): Promise<ChargingRecordDto> {
  const log = o.log ?? (() => {});
  const send = async (step: "start" | "meter" | "stop", body: object): Promise<ChargingRecordDto> => {
    const res = await fetch(`${o.url.replace(/\/$/, "")}/charger/${step}`, {
      method: "POST",
      headers: { "content-type": "application/json", [CHARGER_KEY_HEADER]: o.key },
      body: JSON.stringify(body),
    });
    const answer = (await res.json().catch(() => ({}))) as { message?: string; data?: { record?: ChargingRecordDto } };
    if (!res.ok || !answer.data?.record) throw new Error(`${step} refused (${res.status}): ${answer.message ?? "no answer"}`);
    return answer.data.record;
  };

  const startWh = Math.round(o.meterStartWh ?? 1_000_000 + Math.random() * 1_000_000);
  const soc = (kwh: number) => (o.socPercent !== undefined && o.batteryKwh ? { socPercent: Math.min(100, Math.round((o.socPercent + (kwh / o.batteryKwh) * 100) * 10) / 10) } : {});

  const started = await send("start", { meterWh: startWh, ...soc(0) });
  log(`Recording ${started.kind === "walk_in" ? "walk-in" : "booking"} ${started.sessionId} at ${started.stationName}, ${started.chargerLabel}.`);

  let meterWh = startWh;
  let delivered = 0;
  const powerKw = o.intervalSeconds > 0 ? Math.min(1000, Math.round((o.kwh / o.steps) * (3600 / o.intervalSeconds) * 10) / 10) : undefined;
  for (let step = 1; step <= o.steps && !o.signal?.aborted; step++) {
    await pause(o.intervalSeconds * 1000, o.signal);
    if (o.signal?.aborted) break;
    delivered = (o.kwh * step) / o.steps;
    meterWh = startWh + Math.round(delivered * 1000);
    const record = await send("meter", { meterWh, ...(powerKw !== undefined ? { powerKw } : {}), ...soc(delivered) });
    log(`  ${record.consumedKwh} kWh delivered`);
    if (record.status !== "charging") {
      log("Stopped by the station: the next slot is booked.");
      return record;
    }
  }

  const stopped = await send("stop", { meterWh, ...soc(delivered) });
  log(`Stopped at ${stopped.consumedKwh} kWh. Billing: ${stopped.billing.state}${stopped.billing.reason ? ` (${stopped.billing.reason})` : ""}.`);
  return stopped;
}
