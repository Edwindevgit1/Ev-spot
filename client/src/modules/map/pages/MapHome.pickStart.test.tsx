/* A start picked on the map is the location the charging assistant is told, through the real MapHome and TripStart. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ canvas: null as null | Record<string, unknown>, context: null as unknown }));

vi.mock("../../../hooks/reduxHooks", () => ({ useAppSelector: (sel: (s: unknown) => unknown) => sel({ auth: { user: { role: "user" } } }) }));
vi.mock("../components/MapCanvas", () => ({
  MapCanvas: (props: Record<string, unknown>) => {
    hoisted.canvas = props;
    return null;
  },
}));
vi.mock("../../agent", () => ({
  AgentLauncher: () => null,
  AgentPanel: () => null,
  boundsOfPositions: () => null,
  useActiveRecommendations: () => ({ items: [], byId: new Map(), positions: new Map() }),
  useAgent: ({ context }: { context: unknown }) => {
    hoisted.context = context;
    return { isOpen: false, close: () => {}, toggle: () => {}, currentResults: null };
  },
  withRecommendations: (stations: unknown[]) => stations,
}));
vi.mock("../../user", () => ({ UserSidebar: () => null }));
vi.mock("../components/MapSearch", () => ({ MapSearch: () => null }));
vi.mock("../components/MapControls", () => ({ MapControls: () => null, MapModeToggle: () => null }));
vi.mock("../hooks/useStations", () => ({ useStations: () => ({ stations: [], status: "ready" }) }));
vi.mock("../../../lib/map/useGeolocation", () => ({ useGeolocation: () => ({ status: "denied", current: null, locate: () => {}, locateTick: 0 }) }));
vi.mock("../hooks/useGoogleTiles", () => ({ useGoogleTiles: () => ({ url: null }) }));
vi.mock("../hooks/useRoute", () => ({ useRoute: () => ({ route: null, loading: false, error: null }) }));
vi.mock("../hooks/useFavorites", () => ({ useFavorites: () => ({ isFavorite: () => false, toggleFavorite: () => {}, saving: false }) }));
vi.mock("../../car/services/car.service", () => ({ listCars: () => Promise.resolve([]) }));
vi.mock("../../walkin/services/walkIn.service", () => ({ listWalkIns: () => Promise.resolve([]), cancelWalkIn: () => Promise.resolve(), payWalkIn: () => Promise.resolve() }));
vi.mock("../../booking/services/booking.service", () => ({ getBookings: () => Promise.resolve([]), payBooking: () => Promise.resolve(), activeBookingOf: () => null }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: () => Promise.resolve({ balancePaise: 0 }) }));

import MapHome from "./MapHome";

describe("picking the start on the map", () => {
  it("tells the assistant the picked point when the device's location is blocked", async () => {
    render(
      <MemoryRouter>
        <MapHome />
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(hoisted.context).toMatchObject({ location: null });

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick on map" }));
    expect(hoisted.canvas?.picking).toBe(true);
    act(() => (hoisted.canvas?.onMapClick as (p: [number, number]) => void)([10.01, 76.31]));

    expect(hoisted.context).toMatchObject({ location: { lat: 10.01, lng: 76.31 } });
    expect(hoisted.canvas?.picking).toBe(false);
    expect(hoisted.canvas?.start).toEqual([10.01, 76.31]);
  });

  it("keeps the picked start when the page is loaded again", async () => {
    const page = () => (
      <MemoryRouter>
        <MapHome />
      </MemoryRouter>
    );
    const first = render(page());
    await act(async () => {});
    act(() => (hoisted.canvas?.onMapClick as (p: [number, number]) => void)([10.01, 76.31]));
    first.unmount();

    render(page());
    await act(async () => {});
    expect(hoisted.canvas?.start).toEqual([10.01, 76.31]);
    expect(hoisted.context).toMatchObject({ location: { lat: 10.01, lng: 76.31 } });
  });

  it("takes a plain tap as the start while there is no position from the device", async () => {
    render(
      <MemoryRouter>
        <MapHome />
      </MemoryRouter>,
    );
    await act(async () => {});
    const tap = (p: [number, number]) => act(() => (hoisted.canvas?.onMapClick as (q: [number, number]) => void)(p));

    tap([10.01, 76.31]);
    expect(hoisted.canvas).toMatchObject({ start: [10.01, 76.31], destination: null });
    // Later taps add no destination, so no route or distance is drawn.
    tap([10.2, 76.4]);
    expect(hoisted.canvas).toMatchObject({ start: [10.01, 76.31], destination: null });
  });
});
