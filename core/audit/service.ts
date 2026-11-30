// The audit log service (DIRECTRICES 2.4, 2.7, 3.4, 14.2): the list, one entry and the CSV export
// of the audit page, read as the actor under RLS. Every function first requires the `audit`
// capability (people only: app.can refuses it to access keys and to agents and integrations by
// name); the table's policy then gives only entries of subjects the actor may read. Queries come
// from core/audit/query.ts: whitelisted keys, every value a parameter.
import "server-only";

import { withActor, type Actor, type Tx } from "../db";
import { CUSTOM_FIELD_SUBJECT } from "../custom-fields/types";
import type { ListQueryInput } from "../data/query";
import { runQuery } from "../models/query";
import type { ModelRegistry } from "../models/registry";
import { can, requirePermission } from "../permissions/can";
import { NOTE_SUBJECT } from "../timeline/types";

import {
  auditCountSql,
  auditEntrySql,
  auditPageSql,
  parseEntryId,
  resolveAuditQuery,
  type ActorType,
  type AuditAction,
  type AuditQuery,
  type AuditSqlContext,
} from "./query";

/** The capability of the audit page (DIRECTRICES 2.6: never on a key). */
export const AUDIT_CAPABILITY = "audit";

/** Rows per CSV export (the current filter, all pages, up to this). */
export const AUDIT_CSV_MAX_ROWS = 50_000;
const CSV_BATCH = 500;

export interface OperationSummaryValue {
  readonly key?: unknown;
  readonly params?: unknown;
  /** Field keys the text names (`OperationSummary.fields`). */
  readonly fields?: unknown;
}

/** One audit entry as the list shows it (no values). */
export interface AuditRow {
  readonly id: string;
  readonly createdAt: string;
  readonly subject: string;
  readonly recordId: string;
  readonly action: AuditAction;
  readonly actorType: ActorType;
  readonly userId: string | null;
  readonly keyName: string | null;
  readonly operationId: string | null;
  readonly changedFields: readonly string[];
  /** The operation, when the actor may see it. */
  readonly kind: string | null;
  readonly summary: OperationSummaryValue | null;
  readonly status: string | null;
  readonly undone: boolean;
  /** The record's name from the entry's own values (its model's title column). */
  readonly title: string | null;
}

/** One entry with its values (the detail drawer). */
export interface AuditEntry extends AuditRow {
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
  readonly keyId: string | null;
  readonly operationUserId: string | null;
  readonly operationKeyId: string | null;
}

export interface AuditPage {
  readonly query: AuditQuery;
  readonly rows: readonly AuditRow[];
  readonly total: number;
}

export async function canReadAudit(actor: Actor): Promise<boolean> {
  return can(actor, AUDIT_CAPABILITY, "write");
}

/**
 * Per subject, the column whose value names a record (the model's title field, when it is a
 * plain column visible to everyone who reads the model).
 */
export function titleColumnsOf(models: ModelRegistry): Record<string, string> {
  const columns: Record<string, string> = {};
  for (const model of models.all()) {
    const definition = model.fields[model.titleField];
    if (!definition || definition.expression || definition.visibleTo) continue;
    columns[model.subject] = definition.column ?? model.titleField;
  }
  // Not models, but people name them too: a note by its text, a custom field by its key.
  columns[NOTE_SUBJECT] = "body";
  columns[CUSTOM_FIELD_SUBJECT] = "key";
  return columns;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function toRow(raw: Record<string, unknown>): AuditRow {
  return {
    id: String(raw.id),
    createdAt: toIso(raw.created_at),
    subject: String(raw.subject),
    recordId: String(raw.record_id),
    action: raw.action as AuditAction,
    actorType: raw.actor_type as ActorType,
    userId: (raw.user_id as string | null) ?? null,
    keyName: (raw.key_name as string | null) ?? null,
    operationId: (raw.operation_id as string | null) ?? null,
    changedFields: Array.isArray(raw.changed_fields) ? raw.changed_fields.map(String) : [],
    kind: (raw.kind as string | null) ?? null,
    summary: (raw.summary as OperationSummaryValue | null) ?? null,
    status: (raw.status as string | null) ?? null,
    undone: raw.undone === true,
    title: typeof raw.title === "string" && raw.title !== "" ? raw.title : null,
  };
}

const bagOrNull = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export interface AuditServiceDeps {
  readonly models: ModelRegistry;
  /** The company time zone (a day of the date range starts and ends there). */
  readonly timeZone: string;
}

export interface AuditService {
  list(actor: Actor, input: ListQueryInput, mode?: "strict" | "lenient"): Promise<AuditPage>;
  /** One entry the actor may read, or null (unknown id, or another person's without rights). */
  get(actor: Actor, id: string): Promise<AuditEntry | null>;
  /** Every entry of the current filter and order, in batches (the CSV export). */
  each(
    actor: Actor,
    input: ListQueryInput,
    receive: (rows: readonly AuditRow[]) => void | Promise<void>,
  ): Promise<number>;
  /** Names of people for the actor column and the person filter (only with `audit`). */
  people(actor: Actor): Promise<Map<string, string>>;
  /** Subjects with an audit trail and the registered operation kinds (filter choices). */
  choices(actor: Actor): Promise<{ subjects: string[]; kinds: string[] }>;
  /** Columns of a subject's table never copied into the audit (core_audited_tables). */
  excludedColumns(actor: Actor, subject: string): Promise<string[]>;
}

export function createAuditService({ models, timeZone }: AuditServiceDeps): AuditService {
  const sqlContext = (): AuditSqlContext => ({ timeZone, titleColumns: titleColumnsOf(models) });
  const requireAudit = (actor: Actor) => requirePermission(actor, AUDIT_CAPABILITY, "write");

  return {
    async list(actor, input, mode = "strict") {
      await requireAudit(actor);
      const requested = resolveAuditQuery(input, mode);
      const context = sqlContext();
      return withActor(actor, async (tx) => {
        const [count] = await runQuery<{ total: number }>(tx, auditCountSql(requested, context));
        const total = count?.total ?? 0;
        // From a URL, a page past the end shows the last page (as the generic list).
        const last = Math.max(1, Math.ceil(total / requested.pageSize));
        const query =
          mode === "lenient" && requested.page > last ? { ...requested, page: last } : requested;
        const rows = await runQuery<Record<string, unknown>>(tx, auditPageSql(query, context));
        return { query, rows: rows.map(toRow), total };
      });
    },

    async get(actor, id) {
      await requireAudit(actor);
      const entryId = parseEntryId(id);
      if (!entryId) return null;
      const [raw] = await withActor(actor, (tx) =>
        runQuery<Record<string, unknown>>(tx, auditEntrySql(entryId, sqlContext())),
      );
      if (!raw) return null;
      return {
        ...toRow(raw),
        before: bagOrNull(raw.before),
        after: bagOrNull(raw.after),
        keyId: (raw.key_id as string | null) ?? null,
        operationUserId: (raw.operation_user_id as string | null) ?? null,
        operationKeyId: (raw.operation_key_id as string | null) ?? null,
      };
    },

    async each(actor, input, receive) {
      await requireAudit(actor);
      const query = resolveAuditQuery({ ...input, page: 1 }, "strict");
      const context = sqlContext();
      return withActor(actor, async (tx) => {
        let written = 0;
        while (written < AUDIT_CSV_MAX_ROWS) {
          const limit = Math.min(CSV_BATCH, AUDIT_CSV_MAX_ROWS - written);
          const rows = await runQuery<Record<string, unknown>>(
            tx,
            auditPageSql(query, context, limit, written),
          );
          if (rows.length === 0) break;
          await receive(rows.map(toRow));
          written += rows.length;
          if (rows.length < limit) break;
        }
        return written;
      });
    },

    async people(actor) {
      await requireAudit(actor);
      const rows = await withActor(
        actor,
        (tx: Tx) =>
          tx<{ user_id: string; display_name: string }[]>`
            select user_id::text, display_name from app.audit_people()
          `,
      );
      return new Map(rows.map((row) => [row.user_id, row.display_name]));
    },

    async choices(actor) {
      await requireAudit(actor);
      return withActor(actor, async (tx) => {
        const subjects = await tx<{ subject: string }[]>`
          select distinct subject from app.core_audited_tables order by subject
        `;
        const kinds = await tx<{ kind: string }[]>`
          select kind from app.core_operation_kinds order by kind
        `;
        return {
          subjects: subjects.map((row) => row.subject),
          kinds: kinds.map((row) => row.kind),
        };
      });
    },

    async excludedColumns(actor, subject) {
      await requireAudit(actor);
      const rows = await withActor(
        actor,
        (tx) =>
          tx<{ excluded_columns: string[] }[]>`
            select excluded_columns from app.core_audited_tables where subject = ${subject}
          `,
      );
      return [...new Set(rows.flatMap((row) => row.excluded_columns))];
    },
  };
}
