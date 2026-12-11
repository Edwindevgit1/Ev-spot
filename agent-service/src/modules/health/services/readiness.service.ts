import { type DependencyCheck, type IReadinessService, type Probe, ReadinessFailure, type ReadinessReport } from "../interfaces/IReadinessService.js";

/**
 * Runs every dependency check at once, each with its own timeout, and reports each one. Ready only when all are up.
 * Liveness (/health) does not use this: a slow dependency must not get a healthy process restarted.
 */
export class ReadinessService implements IReadinessService {
  constructor(
    private _probes: Record<string, Probe>,
    private _timeoutMs: number,
  ) {}

  async check(): Promise<ReadinessReport> {
    const entries = await Promise.all(Object.entries(this._probes).map(async ([name, probe]) => [name, await this.run(probe)] as const));
    const checks = Object.fromEntries(entries);
    return { ready: entries.every(([, c]) => c.status === "up"), checks };
  }

  private async run(probe: Probe): Promise<DependencyCheck> {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ReadinessFailure("timed out")), this._timeoutMs);
    });
    try {
      const detail = await Promise.race([probe(this._timeoutMs), timeout]);
      return { status: "up", latencyMs: Date.now() - started, ...(detail ? { detail } : {}) };
    } catch (e) {
      return { status: "down", latencyMs: Date.now() - started, detail: e instanceof ReadinessFailure ? e.message : "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }
}
