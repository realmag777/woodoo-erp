// Undo planning (DIRECTRICES 3.6, 13.2): the inverse of an operation, built from its audit
// entries — the only store of before-values — in reverse order, using each model's undo
// strategy (restore, compensate or refuse), plus the list of records changed after the
// operation, which the undo would overwrite.
import type { Tx } from "../db";
import { requireAdapter, type AdapterRecord, type AdapterSource } from "../records/adapter";
import type { OperationRow } from "../records/operations";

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

function pick(values: Readonly<Record<string, unknown>> | null, fields: readonly string[]) {
  return Object.fromEntries(fields.map((field) => [field, values?.[field] ?? null]));
}

export interface UndoPlan {
  readonly requests: readonly PlanRequest[];
  /** Restored fields per record ("*" for a cancelled create), for the overwrite check. */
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
): Promise<UndoPlan> {
  const groups = groupByRecord(entries).reverse();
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
    if (first.action === "insert") {
      requests.push({ op: "cancel_create", subject, id: recordId });
      touched.set(key, new Set(["*"]));
      continue;
    }
    const fields = [...new Set(recordEntries.flatMap((entry) => entry.changedFields))].sort();
    const before = pick(first.before, fields);
    const after = pick((recordEntries.at(-1) as AuditEntry).after, fields);
    touched.set(key, new Set(fields));
    const strategy = adapter.undoStrategy ? adapter.undoStrategy(record, before, after) : "restore";
    if (strategy === "restore") {
      requests.push({ op: "restore", subject, id: recordId, values: before });
    } else if ("refuse" in strategy) {
      throw new ChangeError("undo_refused", { reason: strategy.refuse, subject });
    } else {
      const parsed = changeSetSchema.parse(strategy.compensate);
      for (const item of parsed.items) {
        requests.push({ ...item, subject: item.subject ?? parsed.subject } as PlanRequest);
      }
    }
  }
  return { requests, touched, titles };
}

/** Records the operation touched that changed afterwards in the same fields (3.6). */
export async function findOverwrites(
  tx: Tx,
  operationId: string,
  entries: readonly AuditEntry[],
  plan: UndoPlan,
): Promise<OverwriteWarning[]> {
  if (entries.length === 0) return [];
  const lastId = Math.max(...entries.map((entry) => entry.id));
  const pairs = [...plan.touched.keys()].map((key) => {
    const [subject, recordId] = key.split(":");
    return { subject, record_id: recordId };
  });
  const later = await tx<
    { subject: string; record_id: string; changed_fields: string[]; operation_id: string | null }[]
  >`
    select a.subject, a.record_id, a.changed_fields, a.operation_id
    from app.core_audit_log a
    join jsonb_to_recordset(${tx.json(pairs)}) as p(subject text, record_id uuid)
      on p.subject = a.subject and p.record_id = a.record_id
    where a.id > ${lastId} and a.operation_id is distinct from ${operationId}
    order by a.id
  `;
  const warnings = new Map<string, { fields: Set<string>; operations: Set<string> }>();
  for (const row of later) {
    const key = `${row.subject}:${row.record_id}`;
    const restored = plan.touched.get(key) ?? new Set<string>();
    const fields = restored.has("*")
      ? row.changed_fields
      : row.changed_fields.filter((field) => restored.has(field));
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
