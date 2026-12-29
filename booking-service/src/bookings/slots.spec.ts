import { describe, expect, it } from "vitest";
import { BOOKING_MESSAGES } from "../constants/messages";
import { istDateStart, slotStartProblem } from "./booking-slots";

const HOUR = 3_600_000;
/** 10:00 IST on 2026-12-24 is 04:30 UTC. */
const at = (iso: string) => new Date(iso);
const NOW = Date.parse("2026-12-20T04:30:00.000Z"); // 10:00 IST

describe("slotStartProblem (the one rule for booking and for listing free slots)", () => {
  it("accepts an hourly slot in opening hours, in the future, within 14 days", () => {
    expect(slotStartProblem(at("2026-12-24T04:30:00.000Z"), NOW)).toBeNull();
    expect(slotStartProblem(new Date(NOW + HOUR), NOW)).toBeNull();
  });

  it("accepts a slot already running while 15 minutes or more are left", () => {
    expect(slotStartProblem(new Date(NOW), NOW + 44 * 60_000)).toBeNull();
  });

  it.each([
    ["with under 15 minutes left", NOW - 45 * 60_000, BOOKING_MESSAGES.SLOT_PAST],
    ["more than 14 days ahead", NOW + 14 * 24 * HOUR + HOUR, BOOKING_MESSAGES.SLOT_WINDOW],
    ["not on the hour", NOW + HOUR + 30 * 60_000, BOOKING_MESSAGES.SLOT_NOT_HOUR],
    ["before 06:00 IST", Date.parse("2026-12-24T23:30:00.000Z"), BOOKING_MESSAGES.SLOT_HOURS],
    ["22:00 IST or later", Date.parse("2026-12-24T16:30:00.000Z"), BOOKING_MESSAGES.SLOT_HOURS],
  ])("refuses a start %s", (_l, ms, message) => {
    expect(slotStartProblem(new Date(ms), NOW)).toBe(message);
  });
});

describe("istDateStart", () => {
  it("is midnight in India for that calendar date", () => {
    expect(new Date(istDateStart("2026-12-24")!).toISOString()).toBe("2026-12-23T18:30:00.000Z");
  });
  it.each(["2026-02-30", "2026-13-01", "26-12-24", "2026-12-24T00:00", "tomorrow", ""])("refuses %s", (v) => {
    expect(istDateStart(v)).toBeNull();
  });
});

describe("time zone: one fixed India offset, no daylight saving, no dependence on the server's own zone", () => {
  it("maps 06:00 IST to 00:30 UTC in every month of the year", () => {
    for (let month = 1; month <= 12; month++) {
      const ymd = `2027-${String(month).padStart(2, "0")}-15`;
      expect(new Date(istDateStart(ymd)! + 6 * HOUR).toISOString()).toBe(`${ymd}T00:30:00.000Z`);
    }
  });

  it("treats the same instants the same way in summer and winter", () => {
    const now = Date.parse("2026-07-10T00:00:00.000Z");
    expect(slotStartProblem(new Date("2026-07-15T00:30:00.000Z"), now)).toBeNull(); // 06:00 IST in July
    expect(slotStartProblem(new Date("2026-07-12T16:30:00.000Z"), now)).toBe(BOOKING_MESSAGES.SLOT_HOURS); // 22:00 IST
    const winterNow = Date.parse("2026-12-01T00:00:00.000Z");
    expect(slotStartProblem(new Date("2026-12-10T00:30:00.000Z"), winterNow)).toBeNull(); // 06:00 IST in December
  });

  it("does not read the process's local time zone", () => {
    // Run under any TZ (e.g. TZ=America/New_York): these values are computed with UTC getters and a fixed offset only.
    expect(new Date(istDateStart("2026-03-08")!).toISOString()).toBe("2026-03-07T18:30:00.000Z"); // US DST starts this day
    expect(new Date(istDateStart("2026-10-25")!).toISOString()).toBe("2026-10-24T18:30:00.000Z"); // EU DST ends this day
  });
});
