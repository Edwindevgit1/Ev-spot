import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChargingRecord, getChargingRecord } from "../services/charging.service";
import { ChargingProgress } from "./ChargingProgress";

vi.mock("../services/charging.service", () => ({ getChargingRecord: vi.fn() }));
const get = vi.mocked(getChargingRecord);

const record = (over: Partial<ChargingRecord> = {}): ChargingRecord => ({
  id: "r1",
  status: "charging",
  consumedKwh: 6,
  expectedKwh: 24,
  powerKw: 30,
  socPercent: 34.6,
  startedAt: "2026-12-22T04:00:00.000Z",
  lastReadingAt: "2026-12-22T04:12:00.000Z",
  billing: { state: "none" },
  ...over,
});
const tick = () => act(() => vi.advanceTimersByTimeAsync(5_000));
const show = async (audience: "driver" | "owner" = "driver", onRecorded = vi.fn()) => {
  const view = render(<ChargingProgress kind="walk_in" sessionId="s1" audience={audience} onRecorded={onRecorded} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  return { ...view, onRecorded };
};

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("ChargingProgress", () => {
  it("shows nothing when no charger reports the session, and keeps asking", async () => {
    get.mockResolvedValue(null);
    const { container } = await show();
    expect(container).toBeEmptyDOMElement();
    await tick();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("follows the charger, then tells the page once the reading is on the bill, and stops asking", async () => {
    get.mockResolvedValueOnce(record());
    const { onRecorded } = await show();
    expect(screen.getByText("6 kWh")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText(/30 kW · Battery 35%/)).toBeInTheDocument();
    expect(onRecorded).not.toHaveBeenCalled();

    get.mockResolvedValue(record({ status: "stopped", consumedKwh: 20, billing: { state: "recorded", bookedKwh: 20 } }));
    await tick();
    await tick();

    expect(screen.getByText("20 kWh")).toBeInTheDocument();
    expect(screen.getByText("Measured by the charger")).toBeInTheDocument();
    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("does not ask the page to reload for a session that was already on the bill when opened", async () => {
    get.mockResolvedValue(record({ status: "stopped", billing: { state: "recorded", bookedKwh: 6 } }));
    const { onRecorded } = await show();
    await tick();
    expect(onRecorded).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("keeps what it shows when a read fails", async () => {
    get.mockResolvedValueOnce(record()).mockRejectedValue(new Error("away"));
    await show();
    await tick();
    expect(screen.getByText("6 kWh")).toBeInTheDocument();
  });

  it("asks the owner to enter the energy when the reading was refused, and gives the driver no internals", async () => {
    get.mockResolvedValue(record({ status: "stopped", billing: { state: "refused", reason: "More than the battery holds." } }));
    const owner = await show("owner");
    expect(screen.getByText(/More than the battery holds\. Enter the energy yourself\./)).toBeInTheDocument();
    owner.unmount();

    await show("driver");
    expect(screen.queryByText(/battery holds/)).not.toBeInTheDocument();
    expect(screen.getByText("The station will confirm the energy delivered.")).toBeInTheDocument();
  });
});
