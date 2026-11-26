// Undo planning (DIRECTRICES 3.6, 13.2): the inverse of an operation, built from its audit
// entries — the only store of before-values — in reverse order, using each model's undo
// strategy (restore, compensate or refuse), plus the list of records changed after the
// operation, which the undo would overwrite.
import type { Tx } from "../db";
import {
  requireAdapter,
  type AdapterRecord,
  type AdapterSource,
  type UndoStrategy,
} from "../records/adapter";
import type { OperationRow } from "../records/operations";
import { CUSTOM_COLUMN, customDiff } from "../records/values";
import { CUSTOM_FIELD_KIND, CUSTOM_FIELD_SUBJECT } from "../custom-fields/types";

import { ChangeError, undoRefusalKeys } from "./errors";
import type { PlanRequest } from "./plan";
import { changeSetSchema } from "./schema";
import type { OverwriteWarning } from "./types";

export interface AuditEntry {
  readonly id: number;
  readonly subject: string;
  readonly recordId: string;
  readonly action: "insert" | "update" | "delete";
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
  readonly changedFields: readonly string[];
}

/** Refuses an operation that cannot be undone at all, whatever its records. */
export function checkUndoable(operation: OperationRow): void {
  if (operation.kind === "undo") throw new ChangeError("undo_of_undo", { operation: operation.id });
  if (operation.status === "undone" || operation.undoneBy) {
    throw new ChangeError("already_undone", { operation: operation.id });
  }
  if (operation.status !== "applied" && operation.status !== "partial") {
    throw new ChangeError("not_undoable", { operation: operation.id, status: operation.status });
  }
}

/**
 * The audit entries of an operation: through the table's policy (own entries; with `audit`, any)
 * or, for a colleague's operation, through app.operation_undo_entries (`undo` and write on every
 * subject it touched).
 */
export async function readAuditEntries(tx: Tx, operationId: string): Promise<AuditEntry[]> {
  const rows = await tx<
    {
      id: string;
      subject: string;
      record_id: string;
      action: AuditEntry["action"];
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
      changed_fields: string[];
    }[]
  >`
    select id, subject, record_id, action, before, after, changed_fields
    from app.core_audit_log
    where operation_id = ${operationId}
    union
    select id, subject, record_id, action, before, after, changed_fields
    from app.operation_undo_entries(${operationId})
    order by id
  `;
  return rows.map((row) => ({
    id: Number(row.id),
    subject: row.subject,
    recordId: row.record_id,
    action: row.action,
    before: row.before,
    after: row.after,
    changedFields: row.changed_fields,
  }));
}

interface RecordGroup {
  readonly subject: string;
  readonly recordId: string;
  readonly entries: AuditEntry[];
}

function groupByRecord(entries: readonly AuditEntry[]): RecordGroup[] {
  const groups = new Map<string, RecordGroup>();
  for (const entry of entries) {
    const key = `${entry.subject}:${entry.recordId}`;
    const group = groups.get(key) ?? {
      subject: entry.subject,
      recordId: entry.recordId,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** How a custom field appears in touched fields and overwrite warnings: `custom.<key>`. */
export function customFieldName(key: string): string {
  return `${CUSTOM_COLUMN}.${key}`;
}

function pick(values: Readonly<Record<string, unknown>> | null, fields: readonly string[]) {
  return Object.fromEntries(fields.map((field) => [field, values?.[field] ?? null]));
}

export interface UndoPlan {
  readonly requests: readonly PlanRequest[];
  /**
   * Restored fields per record ("*" for a cancelled create; custom fields as `custom.<key>`),
   * for the overwrite check.
   */
  readonly touched: ReadonlyMap<string, ReadonlySet<string>>;
  readonly titles: ReadonlyMap<string, string>;
}

async function readCurrent(
  tx: Tx,
  adapters: AdapterSource,
  groups: readonly RecordGroup[],
): Promise<Map<string, AdapterRecord>> {
  const bySubject = new Map<string, string[]>();
  for (const group of groups) {
    bySubject.set(group.subject, [...(bySubject.get(group.subject) ?? []), group.recordId]);
  }
  const current = new Map<string, AdapterRecord>();
  for (const [subject, ids] of bySubject) {
    for (const record of await requireAdapter(adapters, subject).read(tx, ids)) {
      current.set(`${subject}:${record.id}`, record);
    }
  }
  return current;
}

/**
 * The requests that undo an operation, last change first. Refuses (ChangeError `undo_refused`)
 * when a record is locked (issued invoice, 9.2), a model has no adapter, a row was hard-deleted
 * (in the operation or since), or a model's strategy refuses. A record soft-deleted since is
 * excluded by the planner (reason `deleted`), unless the undo brings it back.
 */
export async function buildUndoPlan(
  tx: Tx,
  adapters: AdapterSource,
  entries: readonly AuditEntry[],
  operation: Pick<OperationRow, "kind" | "id">,
): Promise<UndoPlan> {
  const removedValues = operation.kind === CUSTOM_FIELD_KIND;
  // Last change first; for a custom field operation the definition first, so a refused
  // definition never leaves values restored under a field that stays deleted.
  const groups = groupByRecord(entries)
    .reverse()
    .sort(
      (a, b) =>
        Number(removedValues && b.subject === CUSTOM_FIELD_SUBJECT) -
        Number(removedValues && a.subject === CUSTOM_FIELD_SUBJECT),
    );
  for (const group of groups) {
    if (!adapters.get(group.subject)) {
      throw new ChangeError("undo_refused", {
        reason: undoRefusalKeys.notSupported,
        subject: group.subject,
      });
    }
    if (group.entries.some((entry) => entry.action === "delete")) {
      throw new ChangeError("undo_refused", {
        reason: undoRefusalKeys.hardDelete,
        subject: group.subject,
      });
    }
  }
  const current = await readCurrent(tx, adapters, groups);

  const requests: PlanRequest[] = [];
  const touched = new Map<string, Set<string>>();
  const titles = new Map<string, string>();
  for (const { subject, recordId, entries: recordEntries } of groups) {
    const adapter = requireAdapter(adapters, subject);
    const key = `${subject}:${recordId}`;
    const record = current.get(key);
    if (record?.title) titles.set(key, record.title);
    // Hard-deleted since (or no longer visible): the undo would be incomplete, so it is refused.
    if (!record) {
      throw new ChangeError("undo_refused", { reason: undoRefusalKeys.recordMissing, subject });
    }
    const locked = adapter.lockedReason?.(record);
    if (locked) throw new ChangeError("undo_refused", { reason: locked, subject });

    const first = recordEntries[0] as AuditEntry;
    if (first.action === "insert" && adapter.undoStrategy) {
      // A model may compensate a creation instead of cancelling it (append-only stock moves get
      // an opposite move linked to this operation, DIRECTRICES 3.5, 3.6).
      const after = (recordEntries.at(-1) as AuditEntry).after ?? {};
      const strategy = adapter.undoStrategy(record, {}, after, {
        operationId: operation.id,
        action: "insert",
      });
      if (strategy !== "restore") {
        touched.set(key, new Set());
        pushStrategy(requests, strategy, subject);
        continue;
      }
    }
    if (first.action === "insert") {
      // A record that can be neither cancelled nor soft-deleted (a user's profile) stays.
      if (adapter.cancelsCreate === false) {
        throw new ChangeError("undo_refused", { reason: undoRefusalKeys.notSupported, subject });
      }
      requests.push({ op: "cancel_create", subject, id: recordId });
      touched.set(key, new Set(["*"]));
      continue;
    }
    const fields = [...new Set(recordEntries.flatMap((entry) => entry.changedFields))].sort();
    const before = pick(first.before, fields);
    const after = pick((recordEntries.at(-1) as AuditEntry).after, fields);
    // Custom field values: only the keys this operation changed go back (a per-key patch), so
    // values of other custom fields written since stay (3.6 overwrites only the same fields).
    const restored: Record<string, unknown> = { ...before };
    const touchedFields = fields.filter((field) => field !== CUSTOM_COLUMN);
    if (CUSTOM_COLUMN in restored) {
      const keys = customDiff(after[CUSTOM_COLUMN], before[CUSTOM_COLUMN]);
      if (Object.keys(keys).length > 0) restored[CUSTOM_COLUMN] = keys;
      else delete restored[CUSTOM_COLUMN];
      touchedFields.push(...Object.keys(keys).map(customFieldName));
    }
    touched.set(key, new Set(touchedFields));
    const strategy = adapter.undoStrategy
      ? adapter.undoStrategy(record, before, after, { operationId: operation.id, action: "update" })
      : "restore";
    if (removedValues && subject !== CUSTOM_FIELD_SUBJECT) {
      // The values a field's hard delete removed (unset_custom changes nothing but `custom`):
      // they go back even into a soft-deleted record, and only on this path (planner).
      const custom = restored[CUSTOM_COLUMN];
      if (fields.some((field) => field !== CUSTOM_COLUMN) || !custom) {
        throw new ChangeError("undo_refused", { reason: undoRefusalKeys.notSupported, subject });
      }
      requests.push({
        op: "restore_custom",
        subject,
        id: recordId,
        values: { custom: custom as Record<string, unknown> },
      });
    } else if (strategy === "restore") {
      requests.push({ op: "restore", subject, id: recordId, values: restored });
    } else {
      pushStrategy(requests, strategy, subject);
    }
  }
  return { requests: inWriteOrder(adapters, requests), touched, titles };
}

/**
 * The records an undo creates, in each model's write order (`writeOrder`, e.g. stock moves by
 * product), after everything else in its own order: concurrent undos take per-key locks in the same
 * order and cannot deadlock (carried over from 4a).
 */
export function inWriteOrder(
  adapters: AdapterSource,
  requests: readonly PlanRequest[],
): PlanRequest[] {
  const keyOf = (request: PlanRequest) => {
    if (request.op !== "create") return null;
    const order = adapters.get(request.subject)?.writeOrder;
    return order ? `${request.subject} ${order(request.values)}` : null;
  };
  const keyed = requests.map((request, index) => ({ request, index, key: keyOf(request) }));
  return keyed
    .sort((a, b) => {
      if (a.key === null || b.key === null) {
        return a.key === b.key ? a.index - b.index : a.key === null ? -1 : 1;
      }
      return a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index;
    })
    .map((entry) => entry.request);
}

/** A refusal throws; a compensation adds its change set's items (validated like any input). */
function pushStrategy(
  requests: PlanRequest[],
  strategy: Exclude<UndoStrategy, "restore">,
  subject: string,
): void {
  if ("refuse" in strategy) {
    throw new ChangeError("undo_refused", { reason: strategy.refuse, subject });
  }
  const parsed = changeSetSchema.parse(strategy.compensate);
  for (const item of parsed.items) {
    requests.push({ ...item, subject: item.subject ?? parsed.subject } as PlanRequest);
  }
}

/**
 * Records the operation touched that changed afterwards in the same fields (3.6). Later changes
 * may be other people's, whose audit entries the actor may not read (only with `audit`): the
 * database function app.operation_later_changes gives their field names, never their values.
 */
export async function findOverwrites(
  tx: Tx,
  operationId: string,
  entries: readonly AuditEntry[],
  plan: UndoPlan,
): Promise<OverwriteWarning[]> {
  if (entries.length === 0) return [];
  const later = await tx<
    {
      subject: string;
      record_id: string;
      changed_fields: string[];
      operation_id: string | null;
      custom_keys: string[];
    }[]
  >`
    select subject, record_id, changed_fields, operation_id, custom_keys
    from app.operation_later_changes(${operationId})
  `;
  const warnings = new Map<string, { fields: Set<string>; operations: Set<string> }>();
  for (const row of later) {
    const key = `${row.subject}:${row.record_id}`;
    if (!plan.touched.has(key)) continue;
    const restored = plan.touched.get(key) ?? new Set<string>();
    // A later change of `custom` counts per custom field it changed.
    const changed = row.changed_fields.flatMap((field) =>
      field === CUSTOM_COLUMN ? row.custom_keys.map(customFieldName) : [field],
    );
    const fields = restored.has("*") ? changed : changed.filter((field) => restored.has(field));
    if (fields.length === 0) continue;
    const warning = warnings.get(key) ?? {
      fields: new Set<string>(),
      operations: new Set<string>(),
    };
    fields.forEach((field) => warning.fields.add(field));
    if (row.operation_id) warning.operations.add(row.operation_id);
    warnings.set(key, warning);
  }
  return [...warnings].map(([key, { fields, operations }]) => {
    const [subject = "", recordId = ""] = key.split(":");
    const title = plan.titles.get(key);
    return {
      subject,
      recordId,
      ...(title ? { title } : {}),
      fields: [...fields].sort(),
      operationIds: [...operations],
    };
  });
}
