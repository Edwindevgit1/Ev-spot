/*
 * The map while its style is being replaced. MapLibre throws "Style is not done loading" for changes made then, and one thrown
 * from an effect takes the whole page down.
 */
import { act, render, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MapCanvas } from "./MapCanvas";

const hoisted = vi.hoisted(() => ({ maps: [] as unknown[], styles: [] as Array<(style: unknown) => void> }));

/** As much of MapLibre's map as MapCanvas uses. Like the real one, a new style counts as loaded only at its "style.load". */
class FakeMap {
  loaded = false;
  terrain: unknown = undefined;
  terrainSource = false;
  handlers: Record<string, Array<() => void>> = {};
  constructor() {
    hoisted.maps.push(this);
  }
  on(event: string, layerOrHandler: unknown) {
    if (typeof layerOrHandler === "function") (this.handlers[event] ??= []).push(layerOrHandler as () => void);
  }
  setStyle() {
    this.loaded = false;
    this.terrainSource = false;
  }
  /** The style is there, with the relief when it is the real one. */
  finish(real = true) {
    this.loaded = true;
    this.terrainSource = real;
    for (const handler of this.handlers["style.load"] ?? []) handler();
  }
  setTerrain(terrain: { source: string } | null) {
    if (!this.loaded) throw new Error("Style is not done loading.");
    if (terrain && !this.terrainSource) throw new Error("cannot load terrain, because there exists no source with ID");
    this.terrain = terrain;
  }
  getSource = () => (this.terrainSource ? {} : undefined);
  getLayer = () => undefined;
  getPitch = () => 0;
  getBearing = () => 0;
  addControl = () => undefined;
  once = () => undefined;
  setMissingStyleImageResolver = () => undefined;
  easeTo = () => undefined;
  setMaxPitch = () => undefined;
  remove = () => undefined;
}
vi.mock("maplibre-gl", () => ({
  Map: function () {
    return new FakeMap();
  },
  AttributionControl: function () {},
  Marker: function () {},
  LngLatBounds: function () {},
}));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("../../../lib/map/workerSetup", () => ({}));
vi.mock("../lib/overlays", () => ({ CLICKABLE_LAYERS: [], installOverlays: vi.fn(), setAccuracy: vi.fn(), setRoute: vi.fn(), setSelectedStation: vi.fn(), setStations: vi.fn() }));
vi.mock("../../../lib/map/mapStyle.service", () => ({ BUILDINGS_3D_LAYER: "buildings", TERRAIN_SOURCE: "terrain", buildStyle: () => new Promise((resolve) => hoisted.styles.push(resolve)) }));

const props: ComponentProps<typeof MapCanvas> = {
  mode: "2d",
  theme: "light",
  basemap: "default",
  googleTileUrl: null,
  user: null,
  locateTick: 0,
  destination: null,
  route: null,
  stations: [],
  selectedStationId: null,
  focus: null,
  onMapReady: () => undefined,
  onMapClick: () => undefined,
  onSelectStation: () => undefined,
  onViewportChange: () => undefined,
};
const theMap = () => hoisted.maps.at(-1) as FakeMap;
const styleArrives = () => hoisted.styles.at(-1)!({});
let frames: FrameRequestCallback[] = [];
const nextFrame = (at: number) => act(() => frames.splice(0).forEach((frame) => frame(at)));

beforeEach(() => {
  hoisted.maps.length = hoisted.styles.length = 0;
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
});

describe("the map while its style is being replaced", () => {
  it("waits when the real style starts to load just after the blank one is there", async () => {
    render(<MapCanvas {...props} />);
    // Both before React gets to the effects of the first.
    await act(async () => {
      theMap().finish(false);
      styleArrives();
      await Promise.resolve();
      await Promise.resolve();
      expect(theMap().loaded).toBe(false);
    });
    expect(screen.getByRole("region", { name: "Map" })).toBeInTheDocument();
    expect(theMap().terrain).toBeUndefined();

    act(() => theMap().finish());
    expect(theMap().terrain).toBeNull();
  });

  it("applies a change to 3D made meanwhile once the style is there", async () => {
    const { rerender } = render(<MapCanvas {...props} />);
    act(() => theMap().finish(false));
    await act(async () => styleArrives());
    rerender(<MapCanvas {...props} mode="3d" />);
    expect(theMap().terrain).toBeNull();

    act(() => theMap().finish());
    nextFrame(performance.now() + 60_000);
    expect(theMap().terrain).toMatchObject({ source: "terrain", exaggeration: expect.any(Number) as number });
  });

  it("stops raising the relief when the theme changes half way, and has it on the new style", async () => {
    const { rerender } = render(<MapCanvas {...props} />);
    await act(async () => styleArrives());
    act(() => theMap().finish());
    rerender(<MapCanvas {...props} mode="3d" />);
    nextFrame(performance.now() + 10);
    expect(theMap().terrain).toMatchObject({ source: "terrain" });

    rerender(<MapCanvas {...props} mode="3d" theme="dark" />);
    await act(async () => styleArrives());
    theMap().terrain = undefined;
    expect(() => nextFrame(performance.now() + 20)).not.toThrow();
    expect(theMap().terrain).toBeUndefined();
    act(() => theMap().finish());
    expect(theMap().terrain).toMatchObject({ source: "terrain" });
  });
});
