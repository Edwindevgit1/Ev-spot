/*
 * Boundaries for the walk-in calls (Phase 6a, kept through 6c). The one write, createWalkIn, is named by nothing but the EV Spot
 * client yet (the approval executor is a later checkpoint, which narrows this guard to it). The read, listWalkIns, is also
 * used by the walk-in proposal's check, through a read-only view. The model can never reach either, and the agent service
 * reaches EV Spot only over HTTP, never its database.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.includes("/test/") ? [p] : [];
  });
const rel = (p: string) => relative(SRC, p).split("\\").join("/");
/** Source with its comments removed, so a guard matches code and not prose. */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((l) => l.replace(/(^|\s)\/\/.*$/, "$1"))
    .join("\n");
/** The files whose code uses this exact identifier (not a longer name that merely contains it). */
const naming = (word: string) =>
  files(SRC)
    .filter((f) => new RegExp(`\\b${word}\\b`).test(code(readFileSync(f, "utf8"))))
    .map(rel)
    .sort();

/** The files whose code contains this literal text. */
const containing = (text: string) =>
  files(SRC)
    .filter((f) => code(readFileSync(f, "utf8")).includes(text))
    .map(rel)
    .sort();

describe("the walk-in write is reachable only by the walk-in approval, and the read only by its checks (Phase 6d)", () => {
  it("no source file outside the EV Spot client, the walk-in approval and the composition root names createWalkIn", () => {
    expect(naming("createWalkIn")).toEqual(["modules/action/services/walkInApproval.service.ts", "modules/evspot/evspot.api.ts", "shared/config/dependencies.ts"]);
  });

  it("the walk-in read and its interface are named only by the client, the proposal's check and the composition root", () => {
    const allowed = ["modules/action/services/walkInApproval.service.ts", "modules/action/services/walkInCheck.ts", "modules/evspot/evspot.api.ts", "shared/config/dependencies.ts"];
    expect(naming("listWalkIns")).toEqual(allowed);
    expect(naming("IEvSpotWalkInApi")).toEqual(["modules/action/services/walkInApproval.service.ts", "modules/action/services/walkInCheck.ts", "modules/evspot/evspot.api.ts"]);
  });

  it("the proposal's check is typed with a Pick of the read only, never the whole walk-in interface", () => {
    const check = code(readFileSync(join(SRC, "modules/action/services/walkInCheck.ts"), "utf8"))
      .split("\n")
      .filter((l) => !l.startsWith("import "))
      .join("\n");
    expect(check).toMatch(/Pick<IEvSpotWalkInApi,\s*"listWalkIns">/);
    expect(check.match(/IEvSpotWalkInApi/g)?.length).toBe(check.match(/Pick<IEvSpotWalkInApi,/g)?.length);
  });

  it("at runtime, the model's tools, booking proposals and reconciliation have no walk-in call at all, and the walk-in proposal's view has the read but never the write", async () => {
    const deps = await import("../../shared/config/dependencies.js");
    for (const view of [deps.readApi, deps.proposalApi, deps.reconcileApi]) {
      expect("createWalkIn" in view).toBe(false);
      expect("listWalkIns" in view).toBe(false);
    }
    expect("createWalkIn" in deps.walkInProposalApi).toBe(false);
    expect(Object.keys(deps.walkInProposalApi).sort()).toEqual(["chargerAvailability", "listCars", "listWalkIns"]);
  });
});

describe("the agent service never touches the EV Spot database", () => {
  it("no source file imports the EV Spot server's code or the raw MongoDB driver", () => {
    for (const f of files(SRC)) {
      const text = readFileSync(f, "utf8");
      expect(/from\s+["'][^"']*\bserver\/src\b/.test(text), `${rel(f)} imports server code`).toBe(false);
      expect(/from\s+["']mongodb["']/.test(text), `${rel(f)} imports the MongoDB driver`).toBe(false);
    }
  });

  it("only the agent's own database class connects, and it refuses any database that is not evspot_agent*", async () => {
    expect(containing("mongoose.connect(")).toEqual(["shared/config/db.ts"]);
    // AgentDatabase.connect() runs this check before connecting.
    const { assertAgentDatabase } = await import("../../shared/config/db.js");
    for (const uri of ["mongodb://127.0.0.1:27017/evspot", "mongodb://127.0.0.1:27017/evspot_e2e_test"]) expect(() => assertAgentDatabase(uri)).toThrow(/Refusing to use database/);
    expect(readFileSync(join(SRC, "shared/config/db.ts"), "utf8")).toMatch(/async connect\(\)[\s\S]*?assertAgentDatabase\(this\._uri\)[\s\S]*?mongoose\.connect\(/);
  });

  it("the EV Spot client sends every walk-in call over HTTP through IEvSpotClient", () => {
    const api = readFileSync(join(SRC, "modules/evspot/evspot.api.ts"), "utf8");
    expect(api).toMatch(/async createWalkIn[\s\S]*?this\._client\.request/);
    expect(api).toMatch(/async listWalkIns[\s\S]*?this\.get\(/);
    expect(api).not.toMatch(/mongoose|WalkIn\.find|collection\(/);
  });
});
