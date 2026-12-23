import { afterEach, describe, expect, it, vi } from "vitest";
import { chargerCurrent, chargerLabel } from "./chargers";
import { istDay } from "../../../utils/dates";
import { addDaysIst, istMs, todayIst, toIst } from "./slots";

describe("chargerCurrent (must match the server)", () => {
  it("classifies connectors as AC or DC, and GB/T by power", () => {
    expect(chargerCurrent("Type 2")).toBe("AC");
    expect(chargerCurrent("CCS2")).toBe("DC");
    expect(chargerCurrent("GB/T", 22)).toBe("AC");
    expect(chargerCurrent("GB/T", 60)).toBe("DC");
    expect(chargerCurrent("GB/T")).toBe("DC");
  });

  it("labels a charger with its 1-based number, connector, power and current", () => {
    expect(chargerLabel(1, { type: "CCS2", powerKw: 50 })).toBe("Charger 2 · CCS2 · 50 kW · DC");
    expect(chargerLabel(0, { type: "Type 2" })).toBe("Charger 1 · Type 2 · AC");
  });
});

describe("slot times in India time (IST, UTC+05:30)", () => {
  afterEach(() => vi.useRealTimers());

  it("turns an IST date and hour into the right UTC moment", () => {
    expect(new Date(istMs("2026-12-10", 10)).toISOString()).toBe("2026-12-10T04:30:00.000Z");
    expect(new Date(istMs("2026-12-10", 6)).toISOString()).toBe("2026-12-10T00:30:00.000Z");
    // Midnight IST is still the previous day in UTC.
    expect(new Date(istMs("2026-12-10")).toISOString()).toBe("2026-12-09T18:30:00.000Z");
  });

  it("knows today's IST date even when UTC is still on yesterday", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T20:00:00Z")); // 01:30 on the 10th in India
    expect(todayIst()).toBe("2026-12-10");
    vi.setSystemTime(new Date("2026-12-09T18:29:59Z")); // 23:59:59 on the 9th in India
    expect(todayIst()).toBe("2026-12-09");
  });

  it("adds days across month and year ends", () => {
    expect(addDaysIst("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIst("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysIst("2026-12-10", 14)).toBe("2026-12-24");
    expect(addDaysIst("2026-12-10", -10)).toBe("2026-11-30");
  });

  it("toIst moves a UTC moment onto the IST clock", () => {
    expect(new Date(toIst(Date.parse("2026-12-10T04:30:00Z"))).getUTCHours()).toBe(10);
  });

  it("istDay gives the IST calendar day of a booking, for date filters", () => {
    expect(istDay("2026-12-09T18:30:00.000Z")).toBe("2026-12-10");
    expect(istDay("2026-12-09T18:29:00.000Z")).toBe("2026-12-09");
  });
});
