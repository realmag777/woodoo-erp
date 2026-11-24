// Turning what a form or a URL sends (text) into typed field values, the same way in the
// browser and on the server. Locale-aware for numbers ("12,50" in Spanish, DIRECTRICES 4.4) and
// for local date-times (read in the company time zone, stored as UTC instants, 3.2).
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

/** The UTC offset of `timeZone` at `instant`, in minutes (e.g. 60 for Madrid in winter). */
export function zoneOffsetMinutes(timeZone: string, instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/** "2026-11-24T10:30" read as wall-clock time in `timeZone` → ISO instant in UTC. */
export function localDateTimeToIso(text: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const [y, mo, d, h, mi] = match.slice(1).map(Number) as [number, number, number, number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes: the offset at the guessed instant, then at the corrected one (DST edges).
  const first = guess - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000;
  const second = guess - zoneOffsetMinutes(timeZone, new Date(first)) * 60_000;
  const date = new Date(second);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO instant → "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone` (datetime-local inputs). */
export function isoToLocalDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() + zoneOffsetMinutes(timeZone, date) * 60_000);
  return local.toISOString().slice(0, 16);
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
    case "relation":
    case "date": {
      const text = firstText(raw);
      return text === "" ? null : text;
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
      return localDateTimeToIso(text, context.timeZone) ?? UNREADABLE;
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
    case "datetime":
      return typeof value === "string" ? isoToLocalDateTime(value, context.timeZone) : "";
    case "tags":
      return Array.isArray(value) ? value.join(", ") : "";
    case "boolean":
      return value === true ? "true" : "false";
    default:
      return typeof value === "string" ? value : "";
  }
}
