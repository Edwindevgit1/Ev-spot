/** Loads the captured agent-service responses (see README.md) for tests. Not imported by the app. */
export interface Fixture {
  request: { method: string; path: string; body?: unknown };
  status: number;
  /** The response body: an API envelope, or null for 204. */
  body: unknown;
}

const files = import.meta.glob<Fixture>("./*.json", { eager: true, import: "default" });

export function fixture(name: string): Fixture {
  const f = files[`./${name}.json`];
  if (!f) throw new Error(`No fixture named ${name}`);
  return structuredClone(f);
}

export const fixtureNames = (): string[] => Object.keys(files).map((p) => p.replace(/^\.\//, "").replace(/\.json$/, ""));
