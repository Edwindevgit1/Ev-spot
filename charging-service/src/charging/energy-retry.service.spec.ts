import { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AllConfigType } from "../config/config.type";
import type { EnergyReporterService } from "./energy-reporter.service";
import { EnergyRetryService } from "./energy-retry.service";

const started = (reportRetryIntervalMs: number) => {
  const sweep = vi.fn(async () => undefined);
  const retry = new EnergyRetryService({ sweep } as unknown as EnergyReporterService, new ConfigService<AllConfigType>({ charging: { reportRetryIntervalMs } }));
  retry.onApplicationBootstrap();
  return { retry, sweep };
};

describe("sending waiting energy readings again", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("happens at startup and then on the timer, until the service stops", () => {
    const { retry, sweep } = started(1000);
    expect(sweep).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(sweep).toHaveBeenCalledTimes(4);
    retry.beforeApplicationShutdown();
    vi.advanceTimersByTime(3000);
    expect(sweep).toHaveBeenCalledTimes(4);
  });

  it("happens only at startup with an interval of 0", () => {
    const { sweep } = started(0);
    vi.advanceTimersByTime(60_000);
    expect(sweep).toHaveBeenCalledTimes(1);
  });
});
