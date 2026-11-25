// Dates and date-times as people type and read them (DIRECTRICES 3.2, 4.4; docs/design.md 10):
// the day, month and year in the order of the active locale ("25/11/2026" in es-ES and en-GB),
// times as 24-hour "HH:mm", read as wall-clock time in the company time zone and stored as UTC
// instants. Shared by the date picker, the form inputs, the server's form parsing and the list
// filters, in the browser and on the server alike (no Node.js APIs).
import { intlLocales, isLocale } from "../i18n/config";

const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const isoLocal = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

/** The Intl tag of a language code ("es" → "es-ES"); full tags pass through. */
function intlTag(locale: string): string {
  return isLocale(locale) ? intlLocales[locale] : locale;
}

/** Year, month and day form a real calendar date (no 31 February). */
export function isRealDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCFullYear(year);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** "YYYY-MM-DD" of a calendar date. */
export function calendarDate(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Year, month and day of a "YYYY-MM-DD" text, or null. */
export function splitCalendarDate(
  value: string,
): { year: number; month: number; day: number } | null {
  const match = isoDate.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  return isRealDate(year, month, day) ? { year, month, day } : null;
}

export type DatePart = "day" | "month" | "year";

export interface DateLayout {
  /** The order people write the parts in, e.g. day, month, year. */
  readonly order: readonly DatePart[];
  /** The separator between the parts, e.g. "/". */
  readonly separator: string;
}

const layouts = new Map<string, DateLayout>();

/** How `locale` writes a numeric date (from Intl): order of the parts and the separator. */
export function dateLayout(locale: string): DateLayout {
  const tag = intlTag(locale);
  const cached = layouts.get(tag);
  if (cached) return cached;
  const parts = new Intl.DateTimeFormat(tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(new Date(Date.UTC(2026, 10, 25)));
  const order = parts
    .map((part) => part.type)
    .filter((type): type is DatePart => type === "day" || type === "month" || type === "year");
  const literal = parts.find((part) => part.type === "literal")?.value.trim() || "/";
  const layout: DateLayout = {
    order: order.length === 3 ? order : ["day", "month", "year"],
    separator: literal,
  };
  layouts.set(tag, layout);
  return layout;
}

/** "YYYY-MM-DD" → the locale's text ("25/11/2026"); "" for anything else. */
export function formatDateText(value: string, locale: string): string {
  const date = splitCalendarDate(value);
  if (!date) return "";
  const { order, separator } = dateLayout(locale);
  const text: Record<DatePart, string> = {
    day: pad(date.day),
    month: pad(date.month),
    year: pad(date.year, 4),
  };
  return order.map((part) => text[part]).join(separator);
}

/**
 * A date typed in `locale` ("25/11/2026", "25-11-2026", "25.11.26", "5/3/2026") or as ISO
 * ("2026-11-25") → "YYYY-MM-DD"; null when it is not a real date. Two-digit years are 2000–2099.
 */
export function parseDateText(text: string, locale: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const iso = isoDate.exec(trimmed);
  if (iso) return splitCalendarDate(trimmed) ? trimmed : null;
  const pieces = trimmed.split(/\s*[./\-\s]\s*/);
  if (pieces.length !== 3 || !pieces.every((piece) => /^\d{1,4}$/.test(piece))) return null;
  const { order } = dateLayout(locale);
  const value: Partial<Record<DatePart, number>> = {};
  order.forEach((part, index) => {
    value[part] = Number(pieces[index]);
  });
  const yearText = pieces[order.indexOf("year")] as string;
  if (yearText.length !== 2 && yearText.length !== 4) return null;
  const year = yearText.length === 2 ? 2000 + (value.year as number) : (value.year as number);
  const month = value.month as number;
  const day = value.day as number;
  return isRealDate(year, month, day) ? calendarDate(year, month, day) : null;
}

/** A 24-hour time ("9:05", "09:05", "0905") → "HH:mm"; null otherwise. */
export function parseTimeText(text: string): string | null {
  const match = /^(\d{1,2})(?::|\.|h)?(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  if (hours > 23 || minutes > 59) return null;
  return `${pad(hours)}:${pad(minutes)}`;
}

// --- Time zones -----------------------------------------------------------------------------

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
  const match = isoLocal.exec(text);
  if (!match) return null;
  const [y, mo, d, h, mi] = match.slice(1).map(Number) as [number, number, number, number, number];
  if (!isRealDate(y, mo, d) || h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes: the offset at the guessed instant, then at the corrected one (DST edges).
  const first = guess - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000;
  const second = guess - zoneOffsetMinutes(timeZone, new Date(first)) * 60_000;
  const date = new Date(second);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO instant → "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone`. */
export function isoToLocalDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() + zoneOffsetMinutes(timeZone, date) * 60_000);
  return local.toISOString().slice(0, 16);
}

/** The instant a calendar day starts in `timeZone` (ISO, UTC); null for a bad date. */
export function dayStartIso(date: string, timeZone: string): string | null {
  return splitCalendarDate(date) ? localDateTimeToIso(`${date}T00:00`, timeZone) : null;
}

/** The calendar day after "YYYY-MM-DD". */
export function nextCalendarDate(date: string): string | null {
  const parts = splitCalendarDate(date);
  if (!parts) return null;
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  return calendarDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

// --- Date-times as people type them ---------------------------------------------------------

/** An ISO instant → "25/11/2026 14:30" in `locale`, wall-clock time in `timeZone`. */
export function formatDateTimeText(iso: string, locale: string, timeZone: string): string {
  const local = isoToLocalDateTime(iso, timeZone);
  if (!local) return "";
  return `${formatDateText(local.slice(0, 10), locale)} ${local.slice(11, 16)}`;
}

/** Date and time parts of a date-time text ("25/11/2026 14:30", "2026-11-25T14:30"). */
export function splitDateTimeText(text: string): { date: string; time: string } | null {
  const trimmed = text.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2})$/.exec(trimmed);
  if (iso) return { date: iso[1] as string, time: iso[2] as string };
  const match = /^(.+?)[\s,]+(\d{1,2}(?::|\.|h)?\d{2})$/.exec(trimmed);
  if (!match) return null;
  return { date: match[1] as string, time: match[2] as string };
}

/**
 * A date-time typed in `locale` ("25/11/2026 14:30", "25/11/2026, 9:05") or as ISO local time
 * ("2026-11-25T14:30"), read in `timeZone` → ISO instant in UTC; null when unreadable.
 */
export function parseDateTimeText(text: string, locale: string, timeZone: string): string | null {
  const parts = splitDateTimeText(text);
  if (!parts) return null;
  const date = parseDateText(parts.date, locale);
  const time = parseTimeText(parts.time);
  if (!date || !time) return null;
  return localDateTimeToIso(`${date}T${time}`, timeZone);
}

// --- Calendar (browser Date objects) ---------------------------------------------------------

/**
 * "YYYY-MM-DD" → a Date at local noon of that day: the calendar widget works with the browser's
 * local dates, and noon never moves to another day with a DST change.
 */
export function toPickerDate(value: string): Date | undefined {
  const parts = splitCalendarDate(value);
  if (!parts) return undefined;
  const date = new Date(parts.year, parts.month - 1, parts.day, 12);
  date.setFullYear(parts.year);
  return date;
}

/** The calendar day of a local Date picked in the calendar → "YYYY-MM-DD". */
export function fromPickerDate(date: Date): string {
  return calendarDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}
