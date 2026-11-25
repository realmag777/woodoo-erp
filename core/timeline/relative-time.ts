// Relative time of timeline entries and notifications ("hace 5 min", "ayer"), in the active
// language through Intl (DIRECTRICES 4.4; docs/design.md 11.1, 11.3). Older than a week, the date.
// The exact time goes into a tooltip, formatted by the server.

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `at` relative to `now`: "now", minutes, hours, days, then the date in `timeZone`. */
export function relativeTime(
  at: string | Date,
  now: Date,
  locale: string,
  timeZone?: string,
): string {
  const time = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(time.getTime())) return "";
  const seconds = Math.round((time.getTime() - now.getTime()) / 1000);
  const size = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (size < 45) return format.format(0, "second");
  if (size < 45 * MINUTE) return format.format(Math.round(seconds / MINUTE), "minute");
  if (size < 22 * HOUR) return format.format(Math.round(seconds / HOUR), "hour");
  if (size < 7 * DAY) return format.format(Math.round(seconds / DAY), "day");
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).format(time);
}

/** How long until the relative text may change (for a ticking display), in milliseconds. */
export function refreshDelay(at: string | Date, now: Date): number {
  const time = typeof at === "string" ? new Date(at) : at;
  const size = Math.abs(now.getTime() - time.getTime()) / 1000;
  if (size < HOUR) return 30_000;
  if (size < DAY) return 5 * 60_000;
  return 60 * 60_000;
}
