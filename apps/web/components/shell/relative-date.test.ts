import { describe, expect, it } from "vitest";

import { relativeDate } from "./relative-date";

const IST = "Asia/Kolkata"; // UTC+5:30, no daylight saving
const NEW_YORK = "America/New_York"; // UTC-5 in winter, UTC-4 in summer

describe("relativeDate", () => {
  // 06:00 on 11 December in India is 00:30 UTC on 11 December.
  const morningInIndia = Date.parse("2026-12-11T00:30:00.000Z");

  it("counts the viewer's days, not UTC days", () => {
    // 01:00 on 11 December in India is still 10 December in UTC: the same local day.
    expect(relativeDate("2026-12-10T19:30:00.000Z", morningInIndia, IST)).toBe("Today");
    // 23:50 on 10 December in India: the day before, though only six hours ago.
    expect(relativeDate("2026-12-10T18:20:00.000Z", morningInIndia, IST)).toBe("Yesterday");
    // The same two moments for someone on UTC: both fall on 10 December, one day back.
    expect(relativeDate("2026-12-10T19:30:00.000Z", morningInIndia, "UTC")).toBe("Yesterday");
    expect(relativeDate("2026-12-10T18:20:00.000Z", morningInIndia, "UTC")).toBe("Yesterday");
  });

  it("says Today just after local midnight for a chat from the same minute", () => {
    // 00:05 on 11 December in India is 18:35 UTC on 10 December.
    const justAfterMidnight = Date.parse("2026-12-10T18:35:00.000Z");
    expect(relativeDate("2026-12-10T18:33:00.000Z", justAfterMidnight, IST)).toBe("Today");
    // 23:58 on 10 December in India, seven minutes earlier: yesterday.
    expect(relativeDate("2026-12-10T18:28:00.000Z", justAfterMidnight, IST)).toBe("Yesterday");
  });

  it("steps through days, weeks and then a short date", () => {
    expect(relativeDate("2026-12-08T04:30:00.000Z", morningInIndia, IST)).toBe("3d");
    expect(relativeDate("2026-12-05T04:30:00.000Z", morningInIndia, IST)).toBe("6d");
    expect(relativeDate("2026-12-04T04:30:00.000Z", morningInIndia, IST)).toBe("1w");
    expect(relativeDate("2026-11-14T04:30:00.000Z", morningInIndia, IST)).toBe("3w");
    expect(relativeDate("2026-11-13T04:30:00.000Z", morningInIndia, IST)).toBe("13 Nov");
  });

  it("writes the short date in the viewer's zone", () => {
    // 01:00 on 1 November in India is 19:30 UTC on 31 October.
    expect(relativeDate("2026-10-31T19:30:00.000Z", morningInIndia, IST)).toBe("1 Nov");
    expect(relativeDate("2026-10-31T19:30:00.000Z", morningInIndia, "UTC")).toBe("31 Oct");
  });

  it("counts calendar days across a daylight-saving change", () => {
    // Clocks in New York go back on 1 November 2026, so that day lasts 25 hours.
    const mondayMorning = Date.parse("2026-11-02T14:00:00.000Z"); // 09:00 EST, 2 November
    expect(relativeDate("2026-11-01T03:30:00.000Z", mondayMorning, NEW_YORK)).toBe("2d"); // 23:30 EDT, 31 October
    expect(relativeDate("2026-11-01T04:30:00.000Z", mondayMorning, NEW_YORK)).toBe("Yesterday"); // 00:30 EDT, 1 November
    expect(relativeDate("2026-11-02T04:59:00.000Z", mondayMorning, NEW_YORK)).toBe("Yesterday"); // 23:59 EST, 1 November
    expect(relativeDate("2026-11-02T05:00:00.000Z", mondayMorning, NEW_YORK)).toBe("Today"); // 00:00 EST, 2 November
  });

  it("treats a time in the future as today, and a bad date as nothing", () => {
    expect(relativeDate("2026-12-12T10:00:00.000Z", morningInIndia, IST)).toBe("Today");
    expect(relativeDate("not a date", morningInIndia, IST)).toBe("");
    expect(relativeDate("", morningInIndia, IST)).toBe("");
  });

  it("uses the runtime's own zone when none is given", () => {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const value of [
      "2026-12-10T19:30:00.000Z",
      "2026-12-10T18:20:00.000Z",
      "2026-10-31T19:30:00.000Z",
    ]) {
      expect(relativeDate(value, morningInIndia)).toBe(relativeDate(value, morningInIndia, zone));
    }
  });
});
