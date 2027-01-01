/* In development React mounts effects twice, so the map is built, removed and built again. The markers must be on the second. */
import { render } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { MapCanvas } from "./MapCanvas";

const hoisted = vi.hoisted(() => ({ markers: [] as { map: { removed: boolean } | null }[] }));

vi.mock("maplibre-gl", () => {
  class FakeMap {
    removed = false;
    remove() {
      this.removed = true;
    }
    addControl() {}
    on() {}
    once() {}
    flyTo() {}
    setStyle() {}
    getSource() {}
    getLayer() {}
  }
  class Marker {
    map: FakeMap | null = null;
    constructor() {
      hoisted.markers.push(this);
    }
    setLngLat() {
      return this;
    }
    addTo(map: FakeMap) {
      this.map = map;
      return this;
    }
    remove() {
      this.map = null;
    }
  }
  return { Map: FakeMap, Marker, AttributionControl: class {}, LngLatBounds: class {} };
});
vi.mock("../../../lib/map/workerSetup", () => ({}));
vi.mock("../../../lib/map/mapWarnings", () => ({ handleMapWarnings: () => {} }));
vi.mock("../../../lib/map/mapStyle.service", () => ({ buildStyle: () => new Promise(() => {}), BUILDINGS_3D_LAYER: "b", TERRAIN_SOURCE: "t" }));

describe("map markers", () => {
  it("shows a start that is already set when the map opens", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    window.matchMedia ??= (() => ({ matches: false })) as never;
    const nothing = () => {};
    render(
      <StrictMode>
        <MapCanvas
          mode="2d"
          theme="light"
          basemap="default"
          googleTileUrl={null}
          user={null}
          locateTick={0}
          destination={null}
          route={null}
          stations={[]}
          selectedStationId={null}
          focus={null}
          start={[10.01, 76.31]}
          onMapReady={nothing}
          onMapClick={nothing}
          onSelectStation={nothing}
          onViewportChange={nothing}
        />
      </StrictMode>,
    );
    expect(hoisted.markers.filter((m) => m.map && !m.map.removed)).toHaveLength(1);
  });
});
