// Planning: reads the current records, validates every requested change and splits them into
// applicable writes and excluded requests with a reason (DIRECTRICES 13.1, design.md 3.7).
// Preview plans strictly (a change that changes nothing is excluded); apply re-plans leniently
// to check that the same records are still applicable, with their current values.
import type { Tx } from "../db";
import type {
  AdapterRecord,
  AdapterSource,
  ModelAdapter,
  ValidationContext,
} from "../records/adapter";
import { prepareAdapters, requireAdapter } from "../records/adapter";
import { CUSTOM_COLUMN, changedEntries, isBag, mergeCustom, sameValue } from "../records/values";

import { exclusionMessageKeys } from "./errors";
import type { ExcludedItem, ExclusionReason, FieldChange, PlannedItem, PreviewItem } from "./types";

/** A change to plan: a request from the caller, or (apply, undo) a planned item. */
export type PlanRequest =
  | {
      readonly op: "update";
      readonly subject: string;
      readonly id: string;
      readonly patch: Readonly<Record<string, unknown>>;
      readonly expected?: Readonly<Record<string, unknown>>;
      readonly expectedVersion?: string;
      /** Values in stored form (by column): a planned item checked again at apply. */
      readonly stored?: boolean;
    }
  | {
      readonly op: "create";
      readonly subject: string;
      readonly values: Readonly<Record<string, unknown>>;
      readonly stored?: boolean;
      /** A chosen id (a module's own change set: see PlannedItem). */
      readonly id?: string;
    }
  | { readonly op: "delete"; readonly subject: string; readonly id: string }
  | {
      readonly op: "restore";
      readonly subject: string;
      readonly id: string;
      readonly values: Readonly<Record<string, unknown>>;
    }
  | { readonly op: "cancel_create"; readonly subject: string; readonly id: string }
  | {
      readonly op: "unset_custom";
      readonly subject: string;
      readonly id: string;
      readonly keys: readonly string[];
    }
  | {
      readonly op: "restore_custom";
      readonly subject: string;
      readonly id: string;
      readonly values: { readonly custom: Readonly<Record<string, unknown>> };
    };

export interface PlannedEntry {
  readonly index: number;
  readonly item: PlannedItem;
  readonly preview: PreviewItem;
}

export interface Plan {
  readonly planned: readonly PlannedEntry[];
  readonly excluded: readonly ExcludedItem[];
}

export interface PlanOptions {
  /** Take row locks (apply). */
  readonly lock: boolean;
  /** Exclude changes that change nothing (preview). */
  readonly strict: boolean;
  /** A module's own change set or an undo: `serviceOnly` fields are writable. */
  readonly internal?: boolean;
}

/**
 * The request that re-checks a planned item at apply time. Its values are in stored form (by
 * column, `stored`): the model validates them again as such.
 */
export function requestOf(item: PlannedItem): PlanRequest {
  if (item.op === "update") {
    return {
      op: "update",
      subject: item.subject,
      id: item.id,
      patch: item.patch,
      expected: item.before,
      stored: true,
    };
  }
  if (item.op === "create") return { ...item, stored: true };
  return item;
}

function exclusion(
  index: number,
  request: PlanRequest,
  reason: ExclusionReason,
  extra: Pick<ExcludedItem, "params" | "issues"> = {},
): ExcludedItem {
  return {
    index,
    subject: request.subject,
    id: request.op === "create" ? null : request.id,
    reason,
    messageKey: exclusionMessageKeys[reason],
    ...extra,
  };
}

/** Before → after per column; `custom` shows whole objects (its write is a per-key patch). */
function changesOf(
  values: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>> | undefined,
): FieldChange[] {
  return Object.entries(values).map(([field, after]) => ({
    field,
    before: current ? (current[field] ?? null) : null,
    after: field === CUSTOM_COLUMN && current ? mergeCustom(current[field], after) : after,
  }));
}

async function readAll(
  tx: Tx,
  adapters: AdapterSource,
  requests: readonly PlanRequest[],
  lock: boolean,
): Promise<Map<string, AdapterRecord>> {
  const ids = new Map<string, Set<string>>();
  for (const request of requests) {
    requireAdapter(adapters, request.subject);
    if (request.op === "create") continue;
    const set = ids.get(request.subject) ?? new Set<string>();
    set.add(request.id);
    ids.set(request.subject, set);
  }
  const records = new Map<string, AdapterRecord>();
  for (const [subject, set] of ids) {
    const adapter = requireAdapter(adapters, subject);
    for (const record of await adapter.read(tx, [...set], { lock })) {
      records.set(`${subject}:${record.id}`, record);
    }
  }
  return records;
}

type Outcome = { planned: PlannedEntry } | { excluded: ExcludedItem };

function planOne(
  adapter: ModelAdapter,
  context: ValidationContext,
  index: number,
  request: PlanRequest,
  record: AdapterRecord | undefined,
  strict: boolean,
): Outcome {
  const exclude = (reason: ExclusionReason, extra?: Pick<ExcludedItem, "params" | "issues">) => ({
    excluded: exclusion(index, request, reason, extra),
  });
  const entry = (item: PlannedItem, changes: FieldChange[], flagged?: boolean): Outcome => ({
    planned: {
      index,
      item,
      preview: {
        index,
        subject: request.subject,
        op: item.op,
        id: item.op === "create" ? null : item.id,
        ...(record?.title ? { title: record.title } : {}),
        changes,
        ...(flagged ? { changedSinceLoaded: true } : {}),
      },
    },
  });

  // A planned item checked again (apply) holds stored values, keyed by column.
  const validation: ValidationContext =
    "stored" in request && request.stored ? { ...context, stored: true } : context;
  if (request.op === "create") {
    const result = adapter.validate(request.values, "create", undefined, validation);
    if (!result.ok) return exclude("invalid", { issues: result.issues });
    return entry(
      {
        op: "create",
        subject: request.subject,
        values: result.values,
        ...(request.id ? { id: request.id } : {}),
      },
      changesOf(result.values, undefined),
    );
  }

  if (!record) return exclude("not_found");
  // Only a restore that writes deleted_at back (undo of a delete) may touch a soft-deleted
  // record; anything else on it — an undo of an earlier edit included — is excluded. The one
  // exception is a deleted custom field: its hard delete removes values from soft-deleted
  // records too (unset_custom), and only the undo of that operation puts them back there
  // (restore_custom, built by core/changes/undo.ts); the record stays deleted.
  const revives =
    (request.op === "restore" && "deleted_at" in request.values) ||
    request.op === "unset_custom" ||
    request.op === "restore_custom";
  if (record.deleted && !revives) return exclude("deleted");
  const locked = adapter.lockedReason?.(record);
  if (locked) return exclude("locked", { params: { reason: locked } });

  switch (request.op) {
    case "update": {
      const result = adapter.validate(request.patch, "update", record, validation);
      if (!result.ok) return exclude("invalid", { issues: result.issues });
      const patch = strict ? changedEntries(record.values, result.values) : result.values;
      if (Object.keys(patch).length === 0) return exclude("no_change");
      const before = Object.fromEntries(
        Object.keys(patch).map((key) => [key, record.values[key] ?? null]),
      );
      const expected = request.expected;
      // Changed since the caller loaded it: another value in a field it changes, or (with the
      // version it saw) any write of the record since — the stale-write check's own version.
      const flagged =
        (expected !== undefined &&
          Object.keys(expected).some(
            (key) => key in before && !sameValue(expected[key], before[key]),
          )) ||
        (request.expectedVersion !== undefined && record.version !== request.expectedVersion);
      return entry(
        { op: "update", subject: request.subject, id: request.id, patch, before },
        changesOf(patch, record.values),
        flagged,
      );
    }
    case "restore":
    case "restore_custom": {
      const values = strict ? changedEntries(record.values, request.values) : request.values;
      if (Object.keys(values).length === 0) return exclude("no_change");
      return entry({ ...request }, changesOf(values, record.values));
    }
    case "delete":
      return entry({ op: "delete", subject: request.subject, id: request.id }, []);
    case "cancel_create":
      return entry({ op: "cancel_create", subject: request.subject, id: request.id }, []);
    case "unset_custom": {
      const current = isBag(record.values[CUSTOM_COLUMN]) ? record.values[CUSTOM_COLUMN] : {};
      const held = request.keys.filter((key) => Object.hasOwn(current, key));
      if (strict && held.length === 0) return exclude("no_change");
      const patch = Object.fromEntries(request.keys.map((key) => [key, null]));
      return entry(
        { op: "unset_custom", subject: request.subject, id: request.id, keys: request.keys },
        [{ field: CUSTOM_COLUMN, before: current, after: mergeCustom(current, patch) }],
      );
    }
  }
}

/** Plans `requests` in order; the index of each result is its position in `requests`. */
export async function planRequests(
  tx: Tx,
  adapters: AdapterSource,
  requests: readonly PlanRequest[],
  options: PlanOptions,
): Promise<Plan> {
  const records = await readAll(tx, adapters, requests, options.lock);
  const contexts = await prepareAdapters(
    tx,
    adapters,
    requests.map((request) => request.subject),
  );
  const planned: PlannedEntry[] = [];
  const excluded: ExcludedItem[] = [];
  requests.forEach((request, index) => {
    const adapter = requireAdapter(adapters, request.subject);
    const record =
      request.op === "create" ? undefined : records.get(`${request.subject}:${request.id}`);
    const prepared = contexts.get(request.subject) ?? {};
    const context = options.internal ? { ...prepared, internal: true } : prepared;
    const outcome = planOne(adapter, context, index, request, record, options.strict);
    if ("planned" in outcome) planned.push(outcome.planned);
    else excluded.push(outcome.excluded);
  });
  return { planned, excluded };
}
