import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import type { Station } from "../../../lib/map/map.types";
import { CLICKABLE_LAYERS, installOverlays, LAYER, stationFeatures } from "./overlays";
import { PALETTES } from "../../../lib/map/palette";
import { agentBadgeLabel, agentPinImageId } from "./pins";

vi.mock("./pins", async (orig) => ({ ...(await orig<typeof import("./pins")>()), drawPin: () => ({ image: {} as ImageData, pixelRatio: 2 }) }));

const st = (id: string, status: Station["status"] = "available"): Station => ({ id, name: id, position: [9.9, 76.2], status });

describe("stationFeatures", () => {
  it("ordinary stations carry only id and status, so they are drawn as before", () => {
    const fc = stationFeatures([st("a"), st("b", "busy")]);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { id: "a", status: "available" },
      { id: "b", status: "busy" },
    ]);
    expect((fc.features[0]!.geometry as GeoJSON.Point).coordinates).toEqual([76.2, 9.9]); // [lng, lat]
  });
  it("a suggested station also carries its number and badge; one feature per station", () => {
    const fc = stationFeatures([st("a"), st("b"), st("c")], new Map([["b", 2]]));
    expect(fc.features).toHaveLength(3);
    expect(fc.features[1]!.properties).toEqual({ id: "b", status: "available", rank: 2, badge: "2" });
    expect(fc.features[0]!.properties).not.toHaveProperty("badge");
  });
  it("the badge never shows a wrong number: beyond 9 it is a plain 'more' badge", () => {
    expect(agentBadgeLabel(1)).toBe("1");
    expect(agentBadgeLabel(9)).toBe("9");
    expect(agentBadgeLabel(10)).toBe("more");
    expect(agentBadgeLabel(0)).toBe("more");
    expect(agentPinImageId("busy", "3")).toBe("agent-busy-3");
  });
});

describe("installOverlays: the layers", () => {
  const fake = () => {
    const layers: { id: string; filter?: unknown; layout?: Record<string, unknown> }[] = [];
    const images: string[] = [];
    const map = {
      hasImage: () => false,
      removeImage: vi.fn(),
      addImage: (id: string) => images.push(id),
      addSource: vi.fn(),
      addLayer: (l: { id: string }) => layers.push(l),
    };
    installOverlays(map as unknown as MapLibreMap, PALETTES.light.overlay);
    return { layers, images };
  };

  it("draws a numbered pin image for every status and number, next to the ordinary ones", () => {
    const { images } = fake();
    for (const status of ["available", "busy", "offline"]) {
      expect(images).toContain(`station-${status}`);
      for (const n of ["1", "5", "9", "more"]) expect(images).toContain(`agent-${status}-${n}`);
    }
  });
  it("ordinary pins skip suggested stations, the agent layer shows only them, so there is one marker per station", () => {
    const { layers } = fake();
    expect(layers.find((l) => l.id === LAYER.points)!.filter).toEqual(["!", ["has", "badge"]]);
    expect(layers.find((l) => l.id === LAYER.agent)!.filter).toEqual(["has", "badge"]);
  });
  it("the selected pin keeps a suggested station's badge", () => {
    const { layers } = fake();
    const icon = layers.find((l) => l.id === LAYER.selected)!.layout!["icon-image"] as unknown[];
    expect(icon[0]).toBe("case");
    expect(JSON.stringify(icon)).toContain("agent-");
    expect(JSON.stringify(icon)).toContain("station-");
  });
  it("suggested pins can be clicked, above the ordinary ones", () => {
    expect([...CLICKABLE_LAYERS]).toEqual([LAYER.selected, LAYER.agent, LAYER.points]);
  });
});
