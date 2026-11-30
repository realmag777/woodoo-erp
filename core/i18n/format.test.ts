import { describe, expect, it } from "vitest";

import { createFormatters } from "./format";

// Intl output uses narrow no-break spaces in some places; compare with plain spaces.
const plain = (text: string) => text.replace(/[  ]/g, " ");

describe("formatters", () => {
  const es = createFormatters("es");
  const en = createFormatters("en");

  it("formats money from integer cents per locale", () => {
    // Thousands always grouped, also with four digits (user testing C13: "4.500,00 €").
    expect(plain(es.money(123456))).toBe("1.234,56 €");
    expect(plain(es.money(450000))).toBe("4.500,00 €");
    expect(plain(es.money(1234567))).toBe("12.345,67 €");
    expect(en.money(123456)).toBe("€1,234.56");
    expect(plain(es.money(-99))).toBe("-0,99 €");
  });

  it("refuses money that is not integer cents", () => {
    expect(() => es.money(12.5)).toThrow(RangeError);
  });

  it("formats percentages", () => {
    expect(plain(es.percent(0.21))).toBe("21 %");
    expect(en.percent(0.21)).toBe("21%");
  });

  it("formats dates in the company time zone", () => {
    // 23:30 UTC on 22 Nov is already 23 Nov in Madrid.
    const value = "2026-11-22T23:30:00Z";
    expect(es.date(value)).toBe("23 nov 2026");
    expect(en.date(value)).toBe("23 Nov 2026");
    expect(plain(es.dateTime(value))).toBe("23 nov 2026, 0:30");
  });

  it("formats relative times", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    expect(es.relative(new Date("2026-11-24T11:55:00Z"), now)).toBe("hace 5 minutos");
    expect(en.relative(new Date("2026-11-23T12:00:00Z"), now)).toBe("yesterday");
  });

  it("formats plain numbers", () => {
    expect(es.number(1234.5)).toBe("1.234,5");
    expect(es.number(999.5)).toBe("999,5");
    expect(en.number(1234.5)).toBe("1,234.5");
  });
});
