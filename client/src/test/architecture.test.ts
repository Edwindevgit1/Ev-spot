import { posix } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * How the app is put together, checked from its own imports:
 *   src/modules/<feature>  one feature each. A module may use another, but never in a circle.
 *   shared code            (components/ui, constants, hooks, lib, services, theme, types, utils) knows no feature.
 *   the shell              (app, routes, components/layouts, redux/store) puts the features together.
 */
const sources = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/*.test.ts", "!../**/*.test.tsx", "!../**/test/**"], { eager: true, query: "?raw", import: "default" });
const files = new Map(Object.entries(sources).map(([path, text]) => [posix.normalize(posix.join("test", path)), text]));

/** Every import inside src/, as paths from there. Types count: they tie two features together too. */
const imports = [...files].flatMap(([from, text]) => [...text.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)].map((m) => ({ from, to: posix.join(posix.dirname(from), m[1]!) })));
const moduleOf = (path: string) => /^modules\/([^/]+)/.exec(path)?.[1];

describe("the app's structure", () => {
  it("reads its own sources", () => {
    expect(files.size).toBeGreaterThan(150);
    expect(imports.length).toBeGreaterThan(500);
  });

  it("has no circle between feature modules", () => {
    const uses = new Map<string, Set<string>>();
    for (const { from, to } of imports) {
      const [a, b] = [moduleOf(from), moduleOf(to)];
      if (a && b && a !== b) uses.set(a, (uses.get(a) ?? new Set()).add(b));
    }
    const circles: string[] = [];
    const visit = (name: string, trail: string[]) => {
      if (trail.includes(name)) return void circles.push([...trail.slice(trail.indexOf(name)), name].join(" -> "));
      for (const next of uses.get(name) ?? []) visit(next, [...trail, name]);
    };
    for (const name of uses.keys()) visit(name, []);
    expect([...new Set(circles)]).toEqual([]);
  });

  it("keeps shared code free of features", () => {
    const shared = /^(components\/(ui|common)|constants|hooks|lib|services|theme|types|utils|config)\//;
    expect(imports.filter(({ from, to }) => shared.test(from) && moduleOf(to)).map(({ from, to }) => `${from} -> ${to}`)).toEqual([]);
  });

  it("makes backend calls only through the one API client", () => {
    const own = (path: string) => path === "services/api.ts" || path === "services/liveStream.ts" || path === "config/env.ts";
    // Any address of a service or of the gateway, or another way to reach one. Map tiles and geocoding are other companies' APIs.
    const direct = [...files].filter(
      ([path, text]) =>
        !own(path) && /localhost|127\.0\.0\.1|axios\.(create|get|post|put|patch|delete)|new EventSource|new WebSocket|NEXT_PUBLIC_/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/ .*$/gm, "")),
    );
    expect(direct.map(([path]) => path)).toEqual([]);
  });
});
