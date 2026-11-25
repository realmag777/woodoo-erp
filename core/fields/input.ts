// Turning what a form or a URL sends (text) into typed field values, the same way in the
// browser and on the server. Locale-aware for numbers ("12,50" in Spanish, DIRECTRICES 4.4) and
// for dates ("25/11/2026") and date-times, read in the company time zone and stored as UTC
// instants (3.2; core/fields/dates.ts).
import { formatDateText, formatDateTimeText, parseDateText, parseDateTimeText } from "./dates";
import type { FieldDef } from "./types";

/** A value that could not be read (wrong number format, impossible date…). */
export const UNREADABLE = Symbol("unreadable");
export type ParsedInput = unknown | typeof UNREADABLE;

export type RawInput = string | readonly string[] | null | undefined;

function firstText(raw: RawInput): string {
  if (raw === null || raw === undefined) return "";
  return (typeof raw === "string" ? raw : (raw[0] ?? "")).trim();
}

/**
 * Reads a decimal number typed in `locale`: Spanish uses "," for decimals and "." for
 * thousands; English the other way round. A lone "." in Spanish input is read as the decimal
 * point (people type "12.50" too).
 */
export function parseLocaleNumber(text: string, locale: string): number | null {
  const compact = text.replace(/[\s  ]/g, "");
  if (compact === "") return null;
  let normal: string;
  if (locale.startsWith("es")) {
    normal = compact.includes(",") ? compact.replace(/\./g, "").replace(",", ".") : compact;
  } else {
    normal = compact.replace(/,/g, "");
  }
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normal)) return null;
  const value = Number(normal);
  return Number.isFinite(value) ? value : null;
}

export interface InputContext {
  readonly locale: string;
  readonly timeZone: string;
}

/**
 * Typed value of `field` from form input. Empty input is null (or [] for list types); text that
 * cannot be read is UNREADABLE. Range and format rules are checked afterwards (checkValue).
 */
export function parseInput(field: FieldDef, raw: RawInput, context: InputContext): ParsedInput {
  switch (field.type) {
    case "text":
    case "longtext":
    case "email":
    case "phone":
    case "choice":
    case "relation": {
      const text = firstText(raw);
      return text === "" ? null : text;
    }
    case "date": {
      const text = firstText(raw);
      if (text === "") return null;
      return parseDateText(text, context.locale) ?? UNREADABLE;
    }
    case "number":
    case "percent":
    case "money": {
      const text = firstText(raw);
      if (text === "") return null;
      const value = parseLocaleNumber(text, context.locale);
      if (value === null) return UNREADABLE;
      return field.type === "money" ? Math.round(value * 100) : value;
    }
    case "datetime": {
      const text = firstText(raw);
      if (text === "") return null;
      return parseDateTimeText(text, context.locale, context.timeZone) ?? UNREADABLE;
    }
    case "boolean": {
      const text = firstText(raw).toLowerCase();
      return text === "on" || text === "true" || text === "1";
    }
    case "multichoice": {
      const values = typeof raw === "string" ? [raw] : [...(raw ?? [])];
      return values.map((value) => value.trim()).filter((value) => value !== "");
    }
    case "tags": {
      const text = typeof raw === "string" ? raw : (raw ?? []).join(",");
      return text
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag !== "");
    }
  }
}

/** The text an input shows for a stored value (the inverse of parseInput). */
export function formatInput(field: FieldDef, value: unknown, context: InputContext): string {
  if (value === null || value === undefined) return "";
  switch (field.type) {
    case "money":
    case "number":
    case "percent": {
      if (typeof value !== "number") return "";
      const amount = field.type === "money" ? value / 100 : value;
      const fraction = field.type === "money" ? 2 : undefined;
      return new Intl.NumberFormat(context.locale, {
        useGrouping: false,
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction ?? 6,
      }).format(amount);
    }
    case "date":
      return typeof value === "string" ? formatDateText(value, context.locale) : "";
    case "datetime":
      return typeof value === "string"
        ? formatDateTimeText(value, context.locale, context.timeZone)
        : "";
    case "tags":
      return Array.isArray(value) ? value.join(", ") : "";
    case "boolean":
      return value === true ? "true" : "false";
    default:
      return typeof value === "string" ? value : "";
  }
}
