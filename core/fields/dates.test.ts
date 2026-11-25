import { describe, expect, it } from "vitest";

import {
  calendarDate,
  dateLayout,
  dayStartIso,
  formatDateText,
  formatDateTimeText,
  fromPickerDate,
  isRealDate,
  isoToLocalDateTime,
  localDateTimeToIso,
  nextCalendarDate,
  parseDateText,
  parseDateTimeText,
  parseTimeText,
  splitCalendarDate,
  splitDateTimeText,
  toPickerDate,
  zoneOffsetMinutes,
} from "./dates";

const madrid = "Europe/Madrid";

describe("calendar dates", () => {
  it("knows real dates, leap years included", () => {
    expect(isRealDate(2028, 2, 29)).toBe(true);
    expect(isRealDate(2026, 2, 29)).toBe(false);
    expect(isRealDate(2026, 4, 31)).toBe(false);
    expect(isRealDate(2026, 13, 1)).toBe(false);
    expect(isRealDate(0, 1, 1)).toBe(false);
    expect(isRealDate(2026, 1, 0)).toBe(false);
    expect(isRealDate(2026.5, 1, 1)).toBe(false);
    expect(isRealDate(50, 1, 31)).toBe(true);
  });

  it("splits and builds YYYY-MM-DD", () => {
    expect(calendarDate(2026, 3, 5)).toBe("2026-03-05");
    expect(splitCalendarDate("2026-03-05")).toEqual({ year: 2026, month: 3, day: 5 });
    expect(splitCalendarDate("2026-02-30")).toBeNull();
    expect(splitCalendarDate("05/03/2026")).toBeNull();
    expect(nextCalendarDate("2026-12-31")).toBe("2027-01-01");
    expect(nextCalendarDate("2028-02-28")).toBe("2028-02-29");
    expect(nextCalendarDate("nope")).toBeNull();
  });
});

describe("dates as people type them (es and en)", () => {
  it("reads the locale's layout from Intl", () => {
    expect(dateLayout("es")).toEqual({ order: ["day", "month", "year"], separator: "/" });
    expect(dateLayout("en")).toEqual({ order: ["day", "month", "year"], separator: "/" });
    // A month-first locale, to prove the order comes from Intl, not from a constant.
    expect(dateLayout("en-US").order).toEqual(["month", "day", "year"]);
    expect(dateLayout("es")).toBe(dateLayout("es-ES"));
  });

  it("formats YYYY-MM-DD in the locale", () => {
    expect(formatDateText("2026-11-05", "es")).toBe("05/11/2026");
    expect(formatDateText("2026-11-05", "en")).toBe("05/11/2026");
    expect(formatDateText("2026-11-05", "en-US")).toBe("11/05/2026");
    expect(formatDateText("not a date", "es")).toBe("");
  });

  it("parses typed dates in the locale's order, with any common separator", () => {
    for (const text of ["05/11/2026", "5/11/2026", "05-11-2026", "5.11.26", " 05 / 11 / 2026 "]) {
      expect(parseDateText(text, "es")).toBe("2026-11-05");
      expect(parseDateText(text, "en")).toBe("2026-11-05");
    }
    expect(parseDateText("11/05/2026", "en-US")).toBe("2026-11-05");
    expect(parseDateText("2026-11-05", "es")).toBe("2026-11-05");
  });

  it("refuses what is not a real date", () => {
    for (const text of [
      "",
      "31/02/2026",
      "2026-02-31",
      "13/13/2026",
      "05/11",
      "05/11/2026/1",
      "aa/bb/cccc",
      "05/11/202",
      "05/11/20266",
      "mañana",
    ]) {
      expect(parseDateText(text, "es")).toBeNull();
    }
  });

  it("parses 24-hour times", () => {
    expect(parseTimeText("9:05")).toBe("09:05");
    expect(parseTimeText("09:05")).toBe("09:05");
    expect(parseTimeText("0905")).toBe("09:05");
    expect(parseTimeText("14.30")).toBe("14:30");
    expect(parseTimeText("14h30")).toBe("14:30");
    for (const text of ["24:00", "12:60", "9", "nine", "12:5"]) {
      expect(parseTimeText(text)).toBeNull();
    }
  });
});

describe("date-times: company time zone in, UTC stored (3.2)", () => {
  it("knows the offset of Madrid in winter and summer", () => {
    expect(zoneOffsetMinutes(madrid, new Date("2026-01-15T12:00:00Z"))).toBe(60);
    expect(zoneOffsetMinutes(madrid, new Date("2026-07-15T12:00:00Z"))).toBe(120);
  });

  it("round-trips wall-clock time and UTC instants, across DST", () => {
    expect(localDateTimeToIso("2026-07-15T10:30", madrid)).toBe("2026-07-15T08:30:00.000Z");
    expect(localDateTimeToIso("2026-01-15T10:30", madrid)).toBe("2026-01-15T09:30:00.000Z");
    expect(isoToLocalDateTime("2026-07-15T08:30:00.000Z", madrid)).toBe("2026-07-15T10:30");
    expect(isoToLocalDateTime("nope", madrid)).toBe("");
    expect(localDateTimeToIso("2026-02-30T10:00", madrid)).toBeNull();
    expect(localDateTimeToIso("2026-01-15T25:00", madrid)).toBeNull();
    expect(localDateTimeToIso("15/01/2026 10:00", madrid)).toBeNull();
    // The last Sunday of March: 02:00 does not exist in Madrid; it lands on the same instant
    // as 03:00 CEST rather than failing.
    expect(localDateTimeToIso("2026-03-29T03:00", madrid)).toBe("2026-03-29T01:00:00.000Z");
  });

  it("formats and parses date-times in es and en, and round-trips them", () => {
    const stored = "2026-11-25T13:30:00.000Z";
    expect(formatDateTimeText(stored, "es", madrid)).toBe("25/11/2026 14:30");
    expect(formatDateTimeText(stored, "en", madrid)).toBe("25/11/2026 14:30");
    expect(formatDateTimeText("nope", "es", madrid)).toBe("");
    for (const locale of ["es", "en"]) {
      const text = formatDateTimeText(stored, locale, madrid);
      expect(parseDateTimeText(text, locale, madrid)).toBe(stored);
    }
    expect(parseDateTimeText("25/11/2026, 9:05", "es", madrid)).toBe("2026-11-25T08:05:00.000Z");
    expect(parseDateTimeText("2026-11-25T14:30", "en", madrid)).toBe(stored);
    expect(parseDateTimeText("25/11/2026", "es", madrid)).toBeNull();
    expect(parseDateTimeText("31/11/2026 10:00", "es", madrid)).toBeNull();
    expect(parseDateTimeText("25/11/2026 25:00", "es", madrid)).toBeNull();
  });

  it("splits date-time texts", () => {
    expect(splitDateTimeText("25/11/2026 14:30")).toEqual({ date: "25/11/2026", time: "14:30" });
    expect(splitDateTimeText("2026-11-25T9:05")).toEqual({ date: "2026-11-25", time: "9:05" });
    expect(splitDateTimeText("25/11/2026")).toBeNull();
  });

  it("gives the instant a day starts in the company time zone", () => {
    expect(dayStartIso("2026-11-25", madrid)).toBe("2026-11-24T23:00:00.000Z");
    expect(dayStartIso("2026-07-01", madrid)).toBe("2026-06-30T22:00:00.000Z");
    expect(dayStartIso("2026-02-30", madrid)).toBeNull();
  });
});

describe("calendar widget dates", () => {
  it("converts between YYYY-MM-DD and local noon", () => {
    const date = toPickerDate("2026-11-05") as Date;
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
      2026, 10, 5, 12,
    ]);
    expect(fromPickerDate(date)).toBe("2026-11-05");
    expect(toPickerDate("2026-02-30")).toBeUndefined();
    expect(fromPickerDate(new Date(2026, 0, 31, 23, 59))).toBe("2026-01-31");
  });
});
