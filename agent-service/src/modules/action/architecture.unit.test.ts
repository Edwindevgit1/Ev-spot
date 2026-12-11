/*
 * The architecture guard (Phase 5 plan, section 4): only the approval flow can create a booking. Nothing the language model
 * can reach (its tools, the orchestrator) may name createBooking or the approval/reconcile services, and only those two
 * services call createBooking at all.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
  });
const rel = (p: string) => relative(SRC, p).split("\\").join("/");

describe("only the approval flow can create a booking", () => {
  it("the model's tools and the orchestrator never name createBooking, the booking API interface, or the approval services", () => {
    const reachable = [...files(join(SRC, "modules/agent/tools")), ...files(join(SRC, "modules/agent/orchestration"))];
    expect(reachable.length).toBeGreaterThan(5);
    for (const f of reachable) {
      const text = readFileSync(f, "utf8");
      for (const banned of ["createBooking", "IEvSpotBookingApi", "approval.service", "reconcile.service", "/action/"]) {
        expect(text.includes(banned), `${rel(f)} mentions ${banned}`).toBe(false);
      }
    }
  });

  it("only the approval service calls createBooking, and no other source file outside the EV Spot client even names it", () => {
    const callers = files(SRC)
      .filter((f) => /\.createBooking\(/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    expect(callers).toEqual(["modules/action/services/approval.service.ts"]);
    const naming = files(SRC)
      .filter((f) => readFileSync(f, "utf8").includes("createBooking"))
      .map(rel)
      .sort();
    expect(naming).toEqual(["modules/action/services/approval.service.ts", "modules/evspot/evspot.api.ts"]);
  });

  it("only the approval service is typed with the booking write; everything else takes a Pick of the read calls", () => {
    const withWrite: string[] = [];
    for (const f of files(SRC).map(rel)) {
      if (f === "modules/evspot/evspot.api.ts") continue;
      const code = readFileSync(join(SRC, f), "utf8")
        .split("\n")
        .filter((l) => !l.startsWith("import ") && !/^\s*(\*|\/\/|\/\*)/.test(l))
        .join("\n");
      const uses = code.match(/IEvSpotBookingApi/g)?.length ?? 0;
      const picks = code.match(/Pick<IEvSpotBookingApi,/g)?.length ?? 0;
      expect(uses, `${f} uses the whole booking API type`).toBe(picks);
      if (/Pick<IEvSpotBookingApi,[^>]*createBooking/.test(code)) withWrite.push(f);
    }
    expect(withWrite).toEqual(["modules/action/services/approval.service.ts"]);
  });

  it("at runtime, the model's tools, proposals and reconciliation are handed objects with no booking write", async () => {
    const deps = await import("../../shared/config/dependencies.js");
    for (const view of [deps.readApi, deps.proposalApi, deps.reconcileApi]) {
      expect("createBooking" in view).toBe(false);
      expect(Object.values(view).every((v) => typeof v === "function")).toBe(true);
    }
    expect(Object.keys(deps.reconcileApi).sort()).toEqual(["closeBookingRequest", "listBookings"]);
  });

  it("the proposal service and the shared booking check are typed with read calls only", () => {
    const check = readFileSync(join(SRC, "modules/action/services/bookingCheck.ts"), "utf8");
    expect(check).toMatch(/Pick<IEvSpotBookingApi, "bookingQuote" \| "walletBalance">/);
    const proposal = readFileSync(join(SRC, "modules/action/services/proposal.service.ts"), "utf8");
    expect(proposal).not.toMatch(/IEvSpotBookingApi|createBooking/);
  });
});
