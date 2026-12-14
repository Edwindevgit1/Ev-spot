import { describe, expect, it } from "vitest";
import { addDays, dailyFigures, dayKeyOf, monthStartOf, rollUpSeries, seriesStarts, weekStartOf } from "./adminDashboard.service.js";

describe("dashboard days and buckets (Asia/Kolkata)", () => {
  it("reads an instant as the India calendar day, so late UTC evenings belong to the next day", () => {
    // 20:00 UTC on 13 Dec is 01:30 IST on 14 Dec.
    expect(dayKeyOf(new Date("2026-12-13T20:00:00.000Z"))).toBe("2026-12-14");
    expect(dayKeyOf(new Date("2026-12-14T08:00:00.000Z"))).toBe("2026-12-14");
  });

  it("does calendar arithmetic across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("starts a week on Monday and a month on the 1st", () => {
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14"); // a Monday
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14"); // the Sunday after
    expect(monthStartOf("2026-12-14")).toBe("2026-12-01");
  });
});

describe("series starts", () => {
  it("gives 30 days ending today, 12 weeks ending this week, and 12 months ending this month", () => {
    const days = seriesStarts("2026-12-14", "day");
    expect(days).toHaveLength(30);
    expect(days[29]).toBe("2026-12-14");
    expect(days[0]).toBe("2026-11-15");

    const weeks = seriesStarts("2026-12-16", "week");
    expect(weeks).toHaveLength(12);
    expect(weeks[11]).toBe("2026-12-14");
    expect(weeks[0]).toBe("2026-09-28");

    const months = seriesStarts("2026-12-14", "month");
    expect(months).toHaveLength(12);
    expect(months[11]).toBe("2026-12-01");
    expect(months[0]).toBe("2026-01-01");
  });
});

describe("rolling daily figures into a series", () => {
  const today = "2026-12-14";

  it("sums days into their week and month and leaves empty buckets at zero", () => {
    const daily = [
      { day: "2026-12-14", bookings: 2, subscriptionRevenuePaise: 100, commissionRevenuePaise: 5 },
      { day: "2026-12-10", bookings: 1, subscriptionRevenuePaise: 0, commissionRevenuePaise: 7 },
      { day: "2026-11-30", bookings: 4, subscriptionRevenuePaise: 50, commissionRevenuePaise: 0 },
    ];
    const weeks = rollUpSeries(daily, "week", today);
    const thisWeek = weeks.find((p) => p.start === "2026-12-14")!;
    expect(thisWeek).toEqual({ start: "2026-12-14", bookings: 2, subscriptionRevenuePaise: 100, commissionRevenuePaise: 5 });
    const lastWeek = weeks.find((p) => p.start === "2026-12-07")!;
    expect(lastWeek).toEqual({ start: "2026-12-07", bookings: 1, subscriptionRevenuePaise: 0, commissionRevenuePaise: 7 });
    expect(weeks.every((p) => p.start.length === 10)).toBe(true);

    const months = rollUpSeries(daily, "month", today);
    expect(months.find((p) => p.start === "2026-12-01")!.bookings).toBe(3);
    expect(months.find((p) => p.start === "2026-11-01")!.bookings).toBe(4);
    expect(months.find((p) => p.start === "2026-10-01")).toEqual({ start: "2026-10-01", bookings: 0, subscriptionRevenuePaise: 0, commissionRevenuePaise: 0 });
  });

  it("ignores days older than the series", () => {
    const old = [{ day: "2024-01-01", bookings: 9, subscriptionRevenuePaise: 9, commissionRevenuePaise: 9 }];
    const series = rollUpSeries(old, "month", today);
    expect(series.every((p) => p.bookings === 0)).toBe(true);
  });
});

describe("daily figures: live money only", () => {
  it("counts real subscription and commission money, and leaves simulated and unclassified records out", () => {
    const figures = dailyFigures(
      [{ day: "2026-12-14", count: 3 }],
      [
        { day: "2026-12-14", mode: "live", amountPaise: 150_000, count: 1 },
        { day: "2026-12-14", mode: "simulated", amountPaise: 999_000, count: 2 },
        { day: "2026-12-14", mode: null, amountPaise: 777, count: 1 },
      ],
      [
        { day: "2026-12-14", mode: "live", amountPaise: 4_200, count: 2 },
        { day: "2026-12-13", mode: "simulated", amountPaise: 8_000, count: 1 },
      ],
    );
    // A day with only simulated money has no live figures, so it does not appear at all.
    expect(figures).toEqual([{ day: "2026-12-14", bookings: 3, subscriptionRevenuePaise: 150_000, commissionRevenuePaise: 4_200 }]);
  });
});
