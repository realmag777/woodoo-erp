// Operations (DIRECTRICES 3.6): every write of a person, an agent or an integration belongs to
// exactly one row of app.core_operations. These wrappers call the SQL functions that own the
// table (the actor never writes it directly); the actor columns are stamped by the database
// from the transaction settings of withActor.
import "server-only";

import type { Tx } from "../db";

/** An i18n key with its parameters (DIRECTRICES 4.1): how history describes the operation. */
export interface OperationSummary {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
  /**
   * Keys of fields of the operation's subject that the text names (its `{fields}` parameter).
   * Stored as keys, never as labels: each viewer reads the labels in their own language, and only
   * of the fields they may see (`visibleTo`) — `summaryText` in core/audit/view.ts.
   */
  readonly fields?: readonly string[];
}

export type OperationStatus = "applying" | "applied" | "partial" | "failed" | "undone";

export interface OperationStart {
  /** save | bulk | undo | custom_field | a module's own kind. */
  readonly kind: string;
  readonly subject: string;
  readonly summary: OperationSummary;
  readonly undoOf?: string;
  /** Undo only: subjects where compensating changes create records (e.g. stock moves). */
  readonly compensationSubjects?: readonly string[];
}

/** Opens an operation and makes it this transaction's `app.operation_id`. */
export async function beginOperation(tx: Tx, start: OperationStart): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    select app.operation_begin(
      ${start.kind}, ${start.subject}, ${tx.json({ ...start.summary })}, ${start.undoOf ?? null},
      ${tx.array([...(start.compensationSubjects ?? [])])}::text[]
    ) as id
  `;
  return (row as { id: string }).id;
}

/** Attaches this transaction to an operation that is still applying (next batch). */
export async function resumeOperation(tx: Tx, operationId: string): Promise<void> {
  await tx`select app.operation_resume(${operationId})`;
}

export interface OperationReport {
  readonly failed: readonly {
    readonly index: number;
    readonly id: string | null;
    readonly reason: string;
  }[];
  readonly notAttempted: number;
}

/**
 * Closes an operation of the acting user and key and returns its final status. The database
 * counts the records the operation wrote from the audit log; no caller supplies that number. An
 * undo that restored nothing is closed as `failed` whatever was asked.
 */
export async function finishOperation(
  tx: Tx,
  operationId: string,
  status: "applied" | "partial" | "failed",
  report: OperationReport | null = null,
): Promise<"applied" | "partial" | "failed"> {
  const [row] = await tx<{ status: "applied" | "partial" | "failed" }[]>`
    select app.operation_finish(
      ${operationId}, ${status}, ${report ? tx.json({ ...report }) : null}
    ) as status
  `;
  return (row as { status: "applied" | "partial" | "failed" }).status;
}

/** Whether `kind` is a registered operation kind (app.core_operation_kinds). */
export async function isOperationKind(tx: Tx, kind: string): Promise<boolean> {
  const rows = await tx`select 1 from app.core_operation_kinds where kind = ${kind}`;
  return rows.length === 1;
}

/** Marks `operationId` undone by this transaction's applied undo operation. */
export async function markUndone(tx: Tx, operationId: string): Promise<void> {
  await tx`select app.operation_mark_undone(${operationId})`;
}

export interface OperationRow {
  readonly id: string;
  readonly kind: string;
  readonly status: OperationStatus;
  readonly subject: string;
  readonly summary: OperationSummary;
  readonly recordCount: number;
  readonly actorType: "human" | "agent" | "integration" | "system";
  readonly userId: string | null;
  readonly keyId: string | null;
  readonly keyName: string | null;
  readonly createdAt: Date;
  readonly appliedAt: Date | null;
  readonly undoOf: string | null;
  readonly undoneBy: string | null;
}

/** One operation the actor may see (own, or on a subject they may read), or null. */
export async function readOperation(tx: Tx, operationId: string): Promise<OperationRow | null> {
  const [row] = await tx<
    {
      id: string;
      kind: string;
      status: OperationStatus;
      subject: string;
      summary: OperationSummary;
      record_count: number;
      actor_type: OperationRow["actorType"];
      user_id: string | null;
      key_id: string | null;
      key_name: string | null;
      created_at: Date;
      applied_at: Date | null;
      undo_of: string | null;
      undone_by: string | null;
    }[]
  >`
    select id, kind, status, subject, summary, record_count, actor_type, user_id, key_id,
      key_name, created_at, applied_at, undo_of, undone_by
    from app.core_operations
    where id = ${operationId}
  `;
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    subject: row.subject,
    summary: row.summary,
    recordCount: row.record_count,
    actorType: row.actor_type,
    userId: row.user_id,
    keyId: row.key_id,
    keyName: row.key_name,
    createdAt: row.created_at,
    appliedAt: row.applied_at,
    undoOf: row.undo_of,
    undoneBy: row.undone_by,
  };
}
