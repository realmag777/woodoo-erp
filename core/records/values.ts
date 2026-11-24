// Value comparison for "did this write change anything?" — on the JSON form, the way the audit
// log stores values (dates as ISO strings, object keys in any order, undefined properties absent).
//
// The `custom` column (custom field values, DIRECTRICES 11.1) is a bag of fields, not one value:
// a write carries a per-key patch (a key set to null is removed), so two writes that touch
// different custom fields of a record never overwrite each other, and undo restores only the
// keys an operation changed (3.6).

/** The column of every model table that holds custom field values. */
export const CUSTOM_COLUMN = "custom";

type Bag = Readonly<Record<string, unknown>>;

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value === undefined ? null : value;
}

/** JSON text with sorted keys: equal values give equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

export function sameValue(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

export function isBag(value: unknown): value is Bag {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const bag = (value: unknown): Bag => (isBag(value) ? value : {});

/** A custom object with a per-key patch applied: null (or undefined) removes the key. */
export function mergeCustom(base: unknown, patch: unknown): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...bag(base) };
  for (const [key, value] of Object.entries(bag(patch))) {
    if (value === null || value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

/** The keys of `patch` that change `current` (a missing key and null are the same: no value). */
export function customChanges(current: unknown, patch: unknown): Record<string, unknown> {
  const now = bag(current);
  return Object.fromEntries(
    Object.entries(bag(patch))
      .map(([key, value]) => [key, value === undefined ? null : value] as const)
      .filter(([key, value]) => !sameValue(now[key] ?? null, value)),
  );
}

/**
 * The per-key patch that turns custom object `from` into `to`: keys whose value differs, null for
 * a key `to` does not have (undo: from the operation's after-values back to its before-values).
 */
export function customDiff(from: unknown, to: unknown): Record<string, unknown> {
  const source = bag(from);
  const target = bag(to);
  const keys = new Set([...Object.keys(source), ...Object.keys(target)]);
  return Object.fromEntries(
    [...keys]
      .filter((key) => !sameValue(source[key] ?? null, target[key] ?? null))
      .sort()
      .map((key) => [key, target[key] ?? null]),
  );
}

/**
 * The entries of `next` whose value differs from `current`. For `custom`, `next` holds a per-key
 * patch and the result keeps only the keys that change (or drops `custom` when none does).
 */
export function changedEntries(
  current: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    if (key === CUSTOM_COLUMN && isBag(value)) {
      const keys = customChanges(current[key], value);
      if (Object.keys(keys).length > 0) changed[key] = keys;
    } else if (!sameValue(current[key], value)) {
      changed[key] = value;
    }
  }
  return changed;
}
