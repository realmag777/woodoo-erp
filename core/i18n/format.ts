// Formatting with the active locale and the company time zone (DIRECTRICES 4.4, docs/design.md
// 10). Server and client call the same functions with the same locale and time zone, so the
// HTML does not change on hydration. Never build money or date strings by hand.
import { defaultTimeZone, intlLocales, type Locale } from "./config";

export interface Formatters {
  /**
   * Money from integer cents (DIRECTRICES 3.2): 123456 → "1.234,56 €" (es) / "€1,234.56" (en).
   * Thousands are always grouped, also with four digits (Spanish defaults to "1234,56").
   */
  money(cents: number, currency?: string): string;
  /** A plain number, e.g. quantities: 1234.5 → "1.234,5" (es). */
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /** A ratio as a percentage: 0.21 → "21 %" (es) / "21%" (en). */
  percent(ratio: number, maximumFractionDigits?: number): string;
  /** A date for tables: "23 nov 2026" (es). */
  date(value: Date | string | number): string;
  /** Date and time: "23 nov 2026, 14:05" (es). */
  dateTime(value: Date | string | number): string;
  /** Relative time for timelines: "hace 5 minutos" (es). */
  relative(value: Date | string | number, now?: Date): string;
}

const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

function toDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

export function createFormatters(locale: Locale, timeZone: string = defaultTimeZone): Formatters {
  const tag = intlLocales[locale];
  const dateFormat = new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeZone });
  const dateTimeFormat = new Intl.DateTimeFormat(tag, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const relativeFormat = new Intl.RelativeTimeFormat(tag, { numeric: "auto" });

  return {
    money(cents, currency = "EUR") {
      if (!Number.isSafeInteger(cents)) throw new RangeError("money is stored as integer cents");
      return new Intl.NumberFormat(tag, {
        style: "currency",
        currency,
        useGrouping: "always",
      }).format(cents / 100);
    },
    number(value, options) {
      return new Intl.NumberFormat(tag, { useGrouping: "always", ...options }).format(value);
    },
    percent(ratio, maximumFractionDigits = 2) {
      return new Intl.NumberFormat(tag, {
        style: "percent",
        maximumFractionDigits,
        useGrouping: "always",
      }).format(ratio);
    },
    date(value) {
      return dateFormat.format(toDate(value));
    },
    dateTime(value) {
      return dateTimeFormat.format(toDate(value));
    },
    relative(value, now = new Date()) {
      const seconds = Math.round((toDate(value).getTime() - now.getTime()) / 1000);
      const [unit, size] = units.find(([, s]) => Math.abs(seconds) >= s) ?? ["second", 1];
      return relativeFormat.format(Math.round(seconds / size), unit);
    },
  };
}
