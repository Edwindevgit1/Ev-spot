export type DependencyStatus = "up" | "down";

export interface DependencyCheck {
  status: DependencyStatus;
  latencyMs: number;
  /** Short and safe: never a URL, a host name or an error stack. */
  detail?: string;
}

export interface ReadinessReport {
  ready: boolean;
  checks: Record<string, DependencyCheck>;
}

export interface IReadinessService {
  check(): Promise<ReadinessReport>;
}

/** One dependency check. Throws a ReadinessFailure (with a safe detail) or anything else (reported as "unreachable"). */
export type Probe = (timeoutMs: number) => Promise<string | void>;

export class ReadinessFailure extends Error {}
