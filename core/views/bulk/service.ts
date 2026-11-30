// The server side of the bulk editor (DIRECTRICES 13, docs/design.md 3, 11.7), for any model: pages
// of grid rows, the preview of pending cell edits or of a bulk operation on a selection, the apply
// with its report, and the history of bulk operations. Every write goes through the core
// change-set engine (preview → token + exact count → apply in batches of 200 → undo); there is no
// other write path. A selection "by filter" is resolved here, on the server, from the list's
// search params — never a list of ids from the browser — and frozen in the stored preview, so the
// count the person confirms is the count applied. Each function takes the engine and the
// signed-in actor; the app wraps them in server actions after authentication and the same-origin
// check. Answers are localized text, never SQL or stack traces.
import "server-only";

import { z } from "zod";

import {
  applyOperation,
  compatible,
  operationsFor,
  operationSummary,
  roundingEndings,
  type BulkField,
  type BulkSummary,
} from "../../changes/bulk-ops";
import type { BulkOperation } from "../../changes/bulk-ops";
import { ChangeError, changedSincePreviewKey } from "../../changes/errors";
import type { PreviewResult } from "../../changes/types";
import { listInputFromSearchParams } from "../../data/query";
import { withActor, type Actor } from "../../db";
import type { Engine } from "../../engine";
import { formatValue, fieldTypes } from "../../fields/registry";
import type { ResolvedField } from "../../fields/types";
import { summaryFieldLabels, summaryText } from "../../audit/view";
import type { ModelSchema } from "../../models/resolver";
import { can, requirePermission } from "../../permissions/can";
import { PermissionError } from "../../permissions/errors";

import type { ViewContext } from "../format";
import { errorText } from "../record-actions";

import {
  BULK_MAX_RECORDS,
  GRID_PAGE_SIZE,
  type BulkApplyView,
  type BulkHistoryRow,
  type BulkHistoryView,
  type BulkPreviewView,
  type ExcludedRecordView,
  type GridPage,
  type PreviewChangeView,
} from "./types";

/** The capability every bulk change needs, whatever its size (the editor is a bulk tool). */
const BULK_CAPABILITY = "bulk";

const subjectSchema = z.string().max(64);
const uuid = z.uuid();
const valueSchema = z.union([
  z.string().max(10_000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(200)).max(100),
]);
const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const version = z.string().regex(/^[0-9]{1,20}$/);

const operationSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("set"), field: fieldKey, value: valueSchema }),
  z.strictObject({
    op: z.literal("adjust"),
    field: fieldKey,
    by: z.enum(["amount", "percent"]),
    amount: z.number().finite().gte(-1e12).lte(1e12),
  }),
  z.strictObject({ op: z.literal("round"), field: fieldKey, ending: z.enum(roundingEndings) }),
  z.strictObject({ op: z.literal("copy"), from: fieldKey, to: fieldKey }),
  z.strictObject({
    op: z.literal("replace"),
    field: fieldKey,
    find: z.string().min(1).max(200),
    replace: z.string().max(200),
    caseSensitive: z.boolean(),
  }),
]);

const requestSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    subject: subjectSchema,
    mode: z.literal("edits"),
    edits: z
      .array(
        z.strictObject({
          id: uuid,
          version,
          values: z.record(fieldKey, valueSchema),
        }),
      )
      .min(1)
      .max(BULK_MAX_RECORDS),
  }),
  z.strictObject({
    subject: subjectSchema,
    mode: z.literal("operation"),
    selection: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("ids"), ids: z.array(uuid).min(1).max(BULK_MAX_RECORDS) }),
      z.strictObject({ kind: z.literal("filter"), query: z.string().max(4000) }),
    ]),
    versions: z
      .record(uuid, version)
      .refine((versions) => Object.keys(versions).length <= BULK_MAX_RECORDS),
    operation: operationSchema,
  }),
]);

/** What an operation needs of a field of the schema. */
export function bulkField(field: ResolvedField): BulkField {
  return {
    key: field.key,
    type: field.type,
    writable: field.writable,
    ...(field.required ? { required: true } : {}),
    ...(field.type === "choice" || field.type === "multichoice"
      ? {
          options: field.options.map((option) => ({ value: option.value })),
          ...(field.optionsFrom ? { optionsFrom: field.optionsFrom } : {}),
        }
      : {}),
    ...(field.type === "relation" ? { target: field.target } : {}),
    ...(field.type === "number" || field.type === "percent" ? { scale: field.scale ?? 2 } : {}),
    ...(field.type === "money" ? { currency: field.currency ?? "EUR" } : {}),
  };
}

/**
 * The schema of a model whose bulk editor the actor may open: the model has one
 * (`bulkEditorPath`), the actor reads it and holds `bulk`. Every entry of this file starts here,
 * so no row, preview or history is answered for a model without a bulk editor or to a person
 * without the capability.
 */
async function bulkReadSchema(engine: Engine, actor: Actor, subject: string): Promise<ModelSchema> {
  if (!engine.models.get(subject)?.bulkEditorPath) {
    throw new PermissionError("forbidden", { subject: BULK_CAPABILITY, level: "write" });
  }
  const schema = await engine.resolver.getModelSchema(subject, actor);
  if (!schema.access.read) throw new PermissionError("forbidden", { subject, level: "read" });
  await requirePermission(actor, BULK_CAPABILITY, "write");
  return schema;
}

/** The schema of a model the actor may change in bulk: the above, and write on the model. */
async function bulkSchema(engine: Engine, actor: Actor, subject: string): Promise<ModelSchema> {
  const schema = await bulkReadSchema(engine, actor, subject);
  if (!schema.access.update) throw new PermissionError("forbidden", { subject, level: "write" });
  return schema;
}

/**
 * A page of grid rows (the list's filter and order), read as the actor — only for a model whose
 * bulk editor the actor may use (`bulk` and write): the rows carry versions for bulk changes.
 * Null for a bad request or a refusal.
 */
export async function gridRowsForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
): Promise<GridPage | null> {
  const parsed = z
    .strictObject({
      subject: subjectSchema,
      query: z.string().max(4000),
      offset: z.number().int().min(0).max(1_000_000),
    })
    .safeParse(input);
  if (!parsed.success) return null;
  const { subject, query, offset } = parsed.data;
  try {
    await bulkSchema(engine, actor, subject);
  } catch (error) {
    if (error instanceof PermissionError) return null;
    throw error;
  }
  const start = Math.floor(offset / GRID_PAGE_SIZE) * GRID_PAGE_SIZE;
  const result = await engine.data.window(
    actor,
    subject,
    listInputFromSearchParams(new URLSearchParams(query)),
    start,
    GRID_PAGE_SIZE,
  );
  return {
    offset: start,
    total: result.total,
    rows: result.rows.map((row) => ({
      id: row.id,
      version: row.version,
      title: row.title,
      values: row.values,
    })),
    titles: Object.fromEntries(result.relationTitles),
  };
}

/** Formats a change's values with the field, and the signed difference of numbers and money. */
function changeView(
  field: ResolvedField,
  before: unknown,
  after: unknown,
  context: ViewContext & { relationTitles: ReadonlyMap<string, string> },
): PreviewChangeView {
  const show = (value: unknown) => formatValue(field, value, context) || "—";
  const view: PreviewChangeView = {
    field: field.key,
    label: context.label(field.label),
    before: show(before),
    after: show(after),
  };
  if (!fieldTypes[field.type].numeric || typeof before !== "number" || typeof after !== "number") {
    return view;
  }
  const difference = after - before;
  const text = formatValue(field, Math.abs(difference), context);
  return { ...view, delta: `${difference < 0 ? "−" : "+"}${text}` };
}

/** Titles of related records offered by the model's relation fields (for after-values). */
async function relationTitles(
  engine: Engine,
  actor: Actor,
  schema: ModelSchema,
  titles: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const all = new Map(titles);
  if (!schema.fields.some((field) => field.type === "relation")) return all;
  for (const options of (await engine.data.relationOptions(actor, schema.subject)).values()) {
    for (const option of options) all.set(option.value, option.label);
  }
  return all;
}

/** The preview as the dialog shows it: records with their changes, exclusions with reasons. */
async function previewView(
  engine: Engine,
  actor: Actor,
  schema: ModelSchema,
  preview: PreviewResult,
  titles: ReadonlyMap<string, string>,
  related: ReadonlyMap<string, string>,
  skipped: readonly ExcludedRecordView[],
  context: ViewContext,
): Promise<BulkPreviewView> {
  const relationContext = {
    ...context,
    relationTitles: await relationTitles(engine, actor, schema, related),
  };
  const byColumn = new Map(
    schema.fields
      .filter((field) => field.storage.kind === "column")
      .map((field) => [(field.storage as { column: string }).column, field]),
  );
  const customByKey = new Map(
    schema.custom.map((field) => [(field.storage as { key: string }).key, field]),
  );
  const records = preview.items.map((item) => {
    const changes: PreviewChangeView[] = [];
    for (const change of item.changes) {
      if (change.field === "custom") {
        const before = (change.before ?? {}) as Record<string, unknown>;
        const after = (change.after ?? {}) as Record<string, unknown>;
        for (const [key, field] of customByKey) {
          if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
          changes.push(changeView(field, before[key] ?? null, after[key] ?? null, relationContext));
        }
        continue;
      }
      // A column the actor may not see (visibleTo) is never described.
      const field = byColumn.get(change.field);
      if (field) changes.push(changeView(field, change.before, change.after, relationContext));
    }
    return {
      id: item.id ?? "",
      title: (item.id && titles.get(item.id)) || item.title || "—",
      changedSinceLoaded: item.changedSinceLoaded === true,
      changes,
    };
  });
  const excluded: ExcludedRecordView[] = [
    ...skipped,
    ...preview.excluded.map((item) => {
      const issues = (item.issues ?? []).map((issue) => {
        const field = schema.field(issue.field);
        const message = context.t(
          issue.messageKey,
          issue.params as Record<string, string | number>,
        );
        return field ? `${context.label(field.label)}: ${message}` : message;
      });
      return {
        id: item.id,
        title: (item.id && titles.get(item.id)) || "—",
        reason: issues.length > 0 ? issues.join(" ") : context.t(item.messageKey),
      };
    }),
  ];
  return {
    status: preview.count > 0 && preview.token ? "ready" : "empty",
    ...(preview.token ? { token: preview.token } : {}),
    count: preview.count,
    changes: records.reduce((sum, record) => sum + record.changes.length, 0),
    ...(preview.expiresAt ? { expiresAt: preview.expiresAt.toISOString() } : {}),
    records,
    excluded,
    changedSinceLoaded: records.filter((record) => record.changedSinceLoaded).length,
  };
}

const failure = (message: string): BulkPreviewView => ({
  status: "error",
  message,
  count: 0,
  changes: 0,
  records: [],
  excluded: [],
  changedSinceLoaded: 0,
});

/**
 * Previews pending cell edits or a bulk operation on a selection (by hand or by filter), as a
 * change set of the core engine: before → after per record and field, the applicable count with
 * a confirmation token, records changed since loaded (flagged, with their current values), and
 * excluded records with their reasons.
 */
export async function previewBulkForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<BulkPreviewView> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return failure(context.t("views.errors.generic"));
  const request = parsed.data;
  try {
    const schema = await bulkSchema(engine, actor, request.subject);
    const fields = new Map(
      schema.fields.filter((field) => field.writable).map((field) => [field.key, bulkField(field)]),
    );
    let items: {
      op: "update";
      id: string;
      patch: Record<string, unknown>;
      expectedVersion?: string;
    }[];
    let titles: Map<string, string>;
    let related: Map<string, string>;
    let summary: BulkSummary;
    // Records an operation leaves out with a reason of its own (a price of 0 is not rounded).
    const skipped: ExcludedRecordView[] = [];

    if (request.mode === "edits") {
      // Only the model's writable fields the actor sees (cost only for those who may see it).
      for (const edit of request.edits) {
        if (Object.keys(edit.values).some((key) => !fields.has(key))) {
          return failure(context.t("views.bulk.errors.field"));
        }
      }
      const found = await engine.data.matching(
        actor,
        request.subject,
        { ids: request.edits.map((edit) => edit.id) },
        BULK_MAX_RECORDS,
      );
      titles = new Map(found.rows.map((row) => [row.id, row.title]));
      related = new Map();
      items = request.edits.map((edit) => ({
        op: "update",
        id: edit.id,
        patch: { ...edit.values },
        expectedVersion: edit.version,
      }));
      // Cell edits: the fields they wrote (field keys, read in each viewer's language).
      const written = [...new Set(request.edits.flatMap((edit) => Object.keys(edit.values)))];
      summary = { key: "views.bulk.summary", fields: written.slice(0, 50) };
    } else {
      const operation = request.operation as BulkOperation;
      const readable = new Map(
        schema.fields.map((resolved) => [resolved.key, bulkField(resolved)]),
      );
      // Every parameter is checked here, whatever the dialog offered: the field is writable and
      // takes the operation (round: money; ± amount or %: numbers; replace: text), and a copy
      // comes from a field the actor sees whose values fit the target (`compatible`).
      const target = operation.op === "copy" ? operation.to : operation.field;
      const field = fields.get(target);
      const allowed = field ? operationsFor(field) : [];
      if (!field || !allowed.includes(operation.op)) {
        return failure(context.t("views.bulk.errors.field"));
      }
      if (operation.op === "copy") {
        const source = readable.get(operation.from);
        if (!source || !compatible(source, field)) {
          return failure(context.t("views.bulk.errors.copy"));
        }
      }
      const selection = request.selection;
      const found = await engine.data.matching(
        actor,
        request.subject,
        selection.kind === "filter"
          ? { query: listInputFromSearchParams(new URLSearchParams(selection.query)) }
          : { ids: selection.ids },
        BULK_MAX_RECORDS,
      );
      if (found.more) {
        return failure(
          context.t("views.bulk.errors.tooMany", {
            max: context.formatters.number(BULK_MAX_RECORDS),
          }),
        );
      }
      titles = new Map(found.rows.map((row) => [row.id, row.title]));
      related = new Map();
      items = [];
      for (const row of found.rows) {
        const result = applyOperation(operation, readable, row.values);
        if (!result.change) {
          if (result.reason) {
            skipped.push({ id: row.id, title: row.title, reason: context.t(result.reason) });
          }
          continue;
        }
        const expected = request.versions[row.id];
        items.push({
          op: "update",
          id: row.id,
          patch: { [result.field]: result.value },
          ...(expected ? { expectedVersion: expected } : {}),
        });
      }
      // What the operation did ("Sale price +5 %").
      summary = operationSummary(operation, field);
      if (items.length === 0) {
        return { ...failure(context.t("views.bulk.nothing")), status: "empty", excluded: skipped };
      }
    }

    const preview = await engine.changes.preview(actor, {
      subject: request.subject,
      kind: "bulk",
      // Field keys, not labels: each viewer of the history reads them in their own language,
      // and only the fields they may see.
      summary,
      // Values computed from what the preview showed are never applied over a later write.
      unchangedOnly: true,
      items,
    });
    return previewView(engine, actor, schema, preview, titles, related, skipped, context);
  } catch (error) {
    return failure(errorText(error, context));
  }
}

/** Applies a previewed bulk change with its token and the confirmed count; the report. */
export async function applyBulkForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<BulkApplyView> {
  const parsed = z
    .strictObject({
      subject: subjectSchema,
      token: z.string().min(1).max(200),
      count: z.number().int().min(1).max(BULK_MAX_RECORDS),
    })
    .safeParse(input);
  const empty = { applied: 0, batches: 0, failed: [], notAttempted: 0 };
  if (!parsed.success) {
    return { status: "error", message: context.t("views.errors.generic"), ...empty };
  }
  // The records changed since the preview (another apply, a colleague): nothing was written,
  // and a new preview shows the current values.
  const stale = (): BulkApplyView => ({
    status: "error",
    message: context.t("views.bulk.errors.stale"),
    refresh: true,
    ...empty,
  });
  try {
    await bulkSchema(engine, actor, parsed.data.subject);
    const result = await engine.changes.apply(actor, parsed.data.token, parsed.data.count);
    // Another apply wrote the same records between this one's check and its first batch.
    if (
      result.applied === 0 &&
      result.failed.length > 0 &&
      result.failed.every((item) => item.reason === changedSincePreviewKey)
    ) {
      return stale();
    }
    const failedIds = result.failed
      .map((item) => item.id)
      .filter((id): id is string => id !== null)
      .slice(0, 200);
    const titles =
      failedIds.length > 0
        ? new Map(
            (
              await engine.data.matching(actor, parsed.data.subject, { ids: failedIds }, 200)
            ).rows.map((row) => [row.id, row.title]),
          )
        : new Map<string, string>();
    const key =
      result.status === "applied" ? "applied" : result.status === "partial" ? "partial" : "failed";
    return {
      status: result.status,
      message: context.t(`views.bulk.result.${key}`, {
        applied: result.applied,
        failed: result.failed.length + result.notAttempted,
      }),
      applied: result.applied,
      batches: result.batches,
      failed: result.failed.slice(0, 200).map((item) => ({
        id: item.id,
        title: (item.id && titles.get(item.id)) || "—",
        reason: context.t(item.reason),
      })),
      notAttempted: result.notAttempted,
      operationId: result.operationId,
      records: result.written.slice(0, BULK_MAX_RECORDS).map((item) => ({
        subject: item.subject,
        id: item.id,
        action: item.action,
        ...(item.version ? { version: item.version } : {}),
      })),
    };
  } catch (error) {
    if (error instanceof ChangeError && error.code === "stale") return stale();
    // A spent or expired confirmation: a new preview is the way on.
    const refresh =
      error instanceof ChangeError &&
      (error.code === "confirmation_used" || error.code === "confirmation_expired");
    return {
      status: "error",
      message: errorText(error, context),
      ...(refresh ? { refresh: true } : {}),
      ...empty,
    };
  }
}

const HISTORY_PAGE = 50;

const historyStatuses = new Set(["applied", "partial", "failed", "undone", "applying"]);

/**
 * The bulk operations of a model (kind `bulk`), newest first, as the actor may see them (their
 * own, or any on a model they read): when, who (their name; a key's name and type), what, how
 * many records, the status, and whether this person may undo it now.
 */
export async function bulkHistoryForView(
  engine: Engine,
  actor: Actor,
  subject: string,
  page: number,
  context: ViewContext,
): Promise<BulkHistoryView> {
  const schema = await bulkReadSchema(engine, actor, subject);
  const fieldLabel = summaryFieldLabels(schema, context);
  const current = Math.max(1, Math.min(Math.trunc(page) || 1, 1000));
  const [mayUndo, rows] = await Promise.all([
    can(actor, "undo", "write"),
    withActor(actor, async (tx) => {
      const operations = await tx<
        {
          id: string;
          status: string;
          summary: { key?: string; params?: Record<string, string | number>; fields?: unknown };
          record_count: number;
          actor_type: string;
          user_id: string | null;
          key_name: string | null;
          created_at: Date;
          undone_by: string | null;
        }[]
      >`
        select o.id::text, o.status, o.summary, o.record_count, o.actor_type,
          o.user_id::text, o.key_name, o.created_at, o.undone_by::text
        from app.core_operations o
        where o.subject = ${subject} and o.kind = 'bulk'
        order by o.created_at desc, o.id
        limit ${HISTORY_PAGE + 1} offset ${(current - 1) * HISTORY_PAGE}
      `;
      const people =
        operations.length > 0
          ? await tx<{ operation_id: string; display_name: string }[]>`
              select operation_id::text, display_name
              from app.operation_people(${tx.array(operations.map((operation) => operation.id))}::uuid[])
            `
          : [];
      return { operations, people: new Map(people.map((p) => [p.operation_id, p.display_name])) };
    }),
  ]);
  const list: BulkHistoryRow[] = rows.operations.slice(0, HISTORY_PAGE).map((operation) => {
    const status = (
      historyStatuses.has(operation.status) ? operation.status : "failed"
    ) as BulkHistoryRow["statusKey"];
    const person = rows.people.get(operation.id) ?? context.t("audit.unknownPerson");
    const who =
      operation.actor_type === "human" || !operation.key_name
        ? person
        : context.t("audit.keyOf", { key: operation.key_name, person });
    return {
      id: operation.id,
      at: operation.created_at.toISOString(),
      when: context.formatters.dateTime(operation.created_at.toISOString()),
      who,
      actorType: context.t(`audit.actorTypes.${operation.actor_type}`),
      summary: summaryText({ summary: operation.summary, action: "update" }, context, fieldLabel),
      records: operation.record_count,
      status: context.t(`audit.statuses.${status}`),
      statusKey: status,
      undoable:
        mayUndo && (status === "applied" || status === "partial") && operation.undone_by === null,
    };
  });
  return { rows: list, page: current, hasMore: rows.operations.length > HISTORY_PAGE };
}
