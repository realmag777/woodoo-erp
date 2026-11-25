// Entries modules add to a record's timeline through the filter `timeline.entries` (DIRECTRICES
// 1.4, 1.7, 4.1; SPEC "Record timeline"): checked like palette commands — the shape, an id and a
// summary key that both belong to the module whose callback added the entry (the hooks know the
// owner of each callback: a module cannot pass entries off as another's), a real instant —, then
// translated. Malformed entries, duplicates and entries whose summary has no translation are
// dropped, so one faulty module never breaks a record page. Disabled modules add nothing: the
// filter skips their callbacks.
import { z } from "zod";

import type { FilterTrace } from "../hooks";
import type { TimelineEntry } from "../hooks/registry";

import { normalizeAt } from "./cursor";

const idPattern = /^[a-z][a-z0-9_]*\.[a-zA-Z0-9_.:-]{1,80}$/;
const keyPattern = /^[a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_-]+)+$/;

const entrySchema = z.strictObject({
  id: z.string().regex(idPattern),
  at: z.string().max(40),
  kind: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  summaryKey: z.string().regex(keyPattern).max(200),
  summaryParams: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
      z.union([z.string().max(200), z.number()]),
    )
    .optional(),
});

/** A checked module entry, its time normalised (core/timeline/cursor.ts). */
export interface ModuleEntry extends TimelineEntry {
  readonly owner: string;
  /** `m:<id>`: the entry's key on the timeline. */
  readonly key: string;
}

/** An entry of the filter's output with the owner whose callback added it. */
export interface OwnedEntry {
  readonly owner: string;
  readonly entry: unknown;
}

/**
 * The entries of the filter's final value, each with the owner whose callback first returned it
 * (by identity). An entry no callback can be credited with (a value that is not an array, an
 * entry a later callback rebuilt) is left out.
 */
export function ownedEntries(trace: FilterTrace<"timeline.entries">): OwnedEntry[] {
  const owners = new Map<unknown, string>();
  for (const step of trace.steps) {
    for (const entry of Array.isArray(step.value) ? step.value : []) {
      if (!owners.has(entry)) owners.set(entry, step.owner);
    }
  }
  const final = Array.isArray(trace.value) ? trace.value : [];
  return final.flatMap((entry) => {
    const owner = owners.get(entry);
    return owner ? [{ owner, entry }] : [];
  });
}

/** The well-formed entries of their owners, deduplicated (first wins). */
export function checkModuleEntries(raw: readonly OwnedEntry[]): ModuleEntry[] {
  const seen = new Set<string>();
  const entries: ModuleEntry[] = [];
  for (const { owner, entry: candidate } of raw) {
    const parsed = entrySchema.safeParse(candidate);
    if (!parsed.success) continue;
    const mine = `${owner}.`;
    if (!parsed.data.id.startsWith(mine) || !parsed.data.summaryKey.startsWith(mine)) continue;
    const at = normalizeAt(parsed.data.at);
    if (!at || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    entries.push({ ...parsed.data, at, owner, key: `m:${parsed.data.id}` });
  }
  return entries;
}
