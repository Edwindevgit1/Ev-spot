import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const station = (id: string, reviewStatus: string) => ({ id, name: id, latitude: 10, longitude: 76, status: "available", reviewStatus, connectors: [] });
const listMyStations = vi.hoisted(() => vi.fn());
vi.mock("../../station/services/station.service", () => ({ listMyStations }));

import { useOwnStations } from "./useOwnStations";

describe("useOwnStations", () => {
  it("gives the owner's stations, with the ones drivers cannot use shown as offline", async () => {
    listMyStations.mockResolvedValue([station("a", "approved"), station("b", "pending")]);
    const { result } = renderHook(() => useOwnStations(true));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.stations.map((s) => [s.id, s.status])).toEqual([
      ["a", "available"],
      ["b", "offline"],
    ]);
  });

  it("reads nothing for anyone who is not an owner", () => {
    listMyStations.mockClear();
    renderHook(() => useOwnStations(false));
    expect(listMyStations).not.toHaveBeenCalled();
  });
});
