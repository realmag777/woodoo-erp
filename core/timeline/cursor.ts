// Merge and pagination of a record's timeline (docs/design.md 11.3: newest first, "Load more"):
// audit entries, notes and module entries come from separate sources and are merged here by
// time, then by entry key, so every page continues exactly where the last one stopped. Times
// are UTC instants written with microseconds ("2026-11-25T10:00:00.123456Z"), which sort as
// text; keys break ties ("a:<audit id padded>", "n:<note id>", "m:<module entry id>").

export interface TimelineCursor {
  readonly at: string;
  readonly key: string;
}

/** Anything the merge orders: its time and its key. */
export interface Positioned {
  readonly at: string;
  readonly key: string;
}

const atPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const keyPattern = /^[anm]:[A-Za-z0-9_.:-]{1,120}$/;
const isoPattern = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * An ISO 8601 instant as a sortable UTC text with microseconds, or null when it is not one.
 * Digits beyond microseconds are dropped; an offset is converted to UTC.
 */
export function normalizeAt(value: string): string | null {
  const match = isoPattern.exec(value);
  if (!match) return null;
  const [, day = "", time = "", fraction = "", zone = "Z"] = match;
  const offset = zone === "Z" || zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const millis = Date.parse(`${day}T${time}${offset}`);
  if (Number.isNaN(millis)) return null;
  const whole = new Date(millis).toISOString().slice(0, 19);
  return `${whole}.${fraction.padEnd(6, "0").slice(0, 6)}Z`;
}

/** The audit entry key of an id: padded so that keys sort like the ids. */
export function auditKey(id: string | number | bigint): string {
  return `a:${String(id).padStart(19, "0")}`;
}

/** Newer first; at the same time, the greater key first. */
export function compareDesc(a: Positioned, b: Positioned): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  if (a.key === b.key) return 0;
  return a.key < b.key ? 1 : -1;
}

/** Whether `item` comes after (is older than) the cursor. */
export function isAfterCursor(item: Positioned, cursor: TimelineCursor | null): boolean {
  if (!cursor) return true;
  return compareDesc(item, cursor) > 0;
}

export function encodeCursor(cursor: TimelineCursor): string {
  return `${cursor.at}~${cursor.key}`;
}

/** A cursor the browser sent back, or null when it is not one (never trusted as SQL). */
export function decodeCursor(text: unknown): TimelineCursor | null {
  if (typeof text !== "string" || text.length > 200) return null;
  const split = text.indexOf("~");
  if (split < 0) return null;
  const at = text.slice(0, split);
  const key = text.slice(split + 1);
  return atPattern.test(at) && keyPattern.test(key) ? { at, key } : null;
}

export interface MergedPage<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

/**
 * One page from several sources, each already limited to entries after the cursor and holding
 * at most `limit + 1` of them (so a longer merge means there is more). Entries at or before the
 * cursor are dropped whatever a source returned.
 */
export function mergePage<T extends Positioned>(
  sources: readonly (readonly T[])[],
  limit: number,
  cursor: TimelineCursor | null,
): MergedPage<T> {
  const all = sources
    .flat()
    .filter((item) => isAfterCursor(item, cursor))
    .sort(compareDesc);
  const items = all.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    next: all.length > limit && last ? encodeCursor({ at: last.at, key: last.key }) : null,
  };
}
