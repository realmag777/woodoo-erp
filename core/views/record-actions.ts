// What the generic form and undo dialog ask of the server (DIRECTRICES 1.9, 2.4, 2.5, 3.6): save
// a record from form data, preview the undo of an operation, apply it. Each takes the engine and
// the signed-in actor; the app wraps them in server actions after authentication and the
// same-origin check. Errors come back as localized text, never SQL or stack traces.
import "server-only";

import { z } from "zod";

import { describeEntry } from "../audit/describe";
import { describeModelOf } from "../audit/view";
import { ChangeError } from "../changes";
import { batchFailedKey } from "../changes/errors";
import type { FieldChange, UndoPreviewResult } from "../changes/types";
import { describeDefinitionChanges } from "../custom-fields/describe";
import { CUSTOM_FIELD_SUBJECT } from "../custom-fields/types";
import { withActor, type Actor } from "../db";
import { DataError } from "../data/errors";
import type { Engine } from "../engine";
import { CoreError } from "../errors";
import { unreadableRuleOf } from "../fields/check-input";
import { parseInput, UNREADABLE } from "../fields/input";
import type { ResolvedField } from "../fields/types";
import { logger } from "../logger";
import type { ModelSchema } from "../models/resolver";
import type { ModelDefinition } from "../models/types";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { describeNoteChanges } from "../timeline/describe-note";
import { NOTE_SUBJECT } from "../timeline/types";

import type { ViewContext } from "./format";
import { referenceView } from "./reference";
import type {
  ApplyUndoState,
  DeleteState,
  SaveFormState,
  UndoChangeView,
  UndoPreviewView,
} from "./save-state";

const log = logger.child({ area: "views" });

// An empty id: a new record (the create page's form).
const targetSchema = z.strictObject({
  subject: z.string().max(64),
  id: z.union([z.uuid(), z.literal("")]),
});

// The version of the record the form showed (`__version`): the save is refused when the record
// changed meanwhile (stale-write check). Absent (or empty): no check.
const versionSchema = z
  .string()
  .regex(/^[0-9]{1,20}$/)
  .optional();

/** The record version a form carries, or undefined. */
export function formVersion(formData: FormData): string | undefined {
  const raw = formData.get("__version");
  const parsed = versionSchema.safeParse(typeof raw === "string" && raw !== "" ? raw : undefined);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The field keys a partial form submits (`__fields`, comma-separated): a page that shows only
 * some sections of a model (e.g. one Settings section) saves only those. Null: every form field.
 */
function submittedKeys(formData: FormData): Set<string> | null {
  const raw = formData.get("__fields");
  if (typeof raw !== "string" || raw === "") return null;
  return new Set(raw.split(",").slice(0, 200));
}

/** Reads the values of `fields` from form data, typed by their field types. */
function readFormValues(
  fields: readonly ResolvedField[],
  formData: FormData,
  context: ViewContext,
): { values: Record<string, unknown>; fieldErrors: Record<string, string[]> } {
  const values: Record<string, unknown> = {};
  const fieldErrors: Record<string, string[]> = {};
  for (const field of fields) {
    const raw = formData
      .getAll(field.key)
      .filter((entry): entry is string => typeof entry === "string");
    const parsed = parseInput(
      field,
      field.type === "multichoice" ? raw : (raw[0] ?? null),
      context,
    );
    if (parsed === UNREADABLE) {
      fieldErrors[field.key] = [context.t(`validation.${unreadableRuleOf(field.type)}`)];
      continue;
    }
    values[field.key] = parsed;
  }
  return { values, fieldErrors };
}

/** Field name of an issue about the record as a whole (a named database rule). */
const RECORD_ISSUE = "values";

/**
 * A record-service refusal as form state: field issues under their fields, else one message —
 * also for an issue about the whole record (e.g. the last active admin), which no field shows.
 */
function saveErrorState(error: unknown, context: ViewContext): SaveFormState {
  if (error instanceof RecordError && error.code === "invalid" && error.issues.length > 0) {
    const fieldErrors: Record<string, string[]> = {};
    const recordErrors: string[] = [];
    for (const issue of error.issues) {
      const params = Object.fromEntries(
        Object.entries(issue.params ?? {}).map(([name, value]) => [
          name,
          typeof value === "number" ? context.formatters.number(value) : String(value),
        ]),
      );
      const text = context.t(issue.messageKey, params);
      if (issue.field === RECORD_ISSUE) recordErrors.push(text);
      else (fieldErrors[issue.field] ??= []).push(text);
    }
    if (Object.keys(fieldErrors).length === 0) {
      return { status: "error", formError: recordErrors.join(" ") };
    }
    return { status: "error", fieldErrors, formError: context.t("errors.records.invalid") };
  }
  return { status: "error", formError: errorText(error, context) };
}

/** Localized text of a core error (permission, record, change, data) for a form or dialog. */
export function errorText(error: unknown, context: ViewContext): string {
  if (error instanceof PermissionError) return context.t("errors.permissions.forbidden");
  // A database refusal named by its constraint (e.g. a note's edit window): its own message.
  const named = error instanceof RecordError ? error.issues[0] : undefined;
  if (named && named.field === RECORD_ISSUE && !named.params) return context.t(named.messageKey);
  if (error instanceof RecordError || error instanceof ChangeError || error instanceof DataError) {
    const params = Object.fromEntries(
      Object.entries(error.params).filter(([, value]) => typeof value !== "object"),
    ) as Record<string, string | number>;
    if (
      error instanceof ChangeError &&
      error.code === "undo_refused" &&
      typeof params.reason === "string"
    ) {
      return context.t(params.reason);
    }
    return context.t(error.messageKey, params);
  }
  if (error instanceof CoreError) return context.t("views.errors.generic");
  log.error("view action failed", { error });
  return context.t("views.errors.generic");
}

/** The writable fields a form submits, in form order (built-in sections, then custom). */
export function formFields(schema: ModelSchema): ResolvedField[] {
  const keys = schema.form.flatMap((section) => section.rows.flat());
  return keys
    .map((key) => schema.field(key))
    .filter((field): field is ResolvedField => !!field && field.writable);
}

/**
 * Saves one record from a form — a new one when the form has no id: reads only the model's
 * writable form fields, typed by their field types, and calls the record service (validation,
 * permission, write, audit, one operation).
 */
export async function saveRecordFromForm(
  engine: Engine,
  actor: Actor,
  formData: FormData,
  context: ViewContext,
): Promise<SaveFormState> {
  const target = targetSchema.safeParse({
    subject: formData.get("__subject"),
    id: formData.get("__id"),
  });
  if (!target.success) return { status: "error", formError: context.t("views.errors.generic") };
  const { subject, id } = target.data;

  const subset = submittedKeys(formData);

  const creating = id === "";
  try {
    const schema = await engine.resolver.getModelSchema(subject, actor);
    if (!(creating ? schema.access.create : schema.access.update)) {
      throw new PermissionError("forbidden", { subject, level: "write" });
    }

    const fields = formFields(schema).filter((field) => !subset || subset.has(field.key));
    const { values, fieldErrors } = readFormValues(fields, formData, context);
    if (Object.keys(fieldErrors).length > 0) {
      return { status: "error", fieldErrors, formError: context.t("errors.records.invalid") };
    }

    const expectedVersion = creating ? undefined : formVersion(formData);
    const result = await engine.records.save(
      actor,
      subject,
      creating ? { values } : { id, values, ...(expectedVersion ? { expectedVersion } : {}) },
    );
    const version = result.record.version ? { version: result.record.version } : {};
    if (!result.changed) {
      return { status: "unchanged", operationId: null, savedAt: Date.now(), ...version };
    }
    return {
      status: "saved",
      operationId: result.operationId,
      savedAt: Date.now(),
      ...version,
      ...(result.created ? { recordId: result.record.id } : {}),
    };
  } catch (error) {
    if (error instanceof RecordError && error.code === "stale" && !creating) {
      return staleState(engine, actor, subject, id, context);
    }
    if (error instanceof RecordError && error.code === "conflict") {
      const schema = await engine.resolver.getModelSchema(subject, actor).catch(() => null);
      const field = schema ? await duplicateField(actor, error, schema) : null;
      if (field) {
        return {
          status: "error",
          fieldErrors: { [field.key]: [context.t("errors.records.duplicate")] },
          formError: context.t("errors.records.invalid"),
        };
      }
    }
    return saveErrorState(error, context);
  }
}

/**
 * The one column a unique index covers, from its definition ("… USING btree (lower(sku))" →
 * `sku`); null for an index over several columns (a document number's year and sequence).
 */
export function uniqueColumn(indexDefinition: string): string | null {
  const inner = /USING \w+ \((.*?)\)(?: WHERE .*)?$/i.exec(indexDefinition)?.[1] ?? "";
  if (inner.includes(",")) return null;
  const names = (inner.match(/[a-z_][a-z0-9_]*/gi) ?? []).filter(
    (name) => !/^(lower|text)$/i.test(name),
  );
  return names.length === 1 ? (names[0] as string) : null;
}

/**
 * The form field a unique-value refusal is about (user testing P02), for every model: the
 * refusal names its unique index (the key's values stay hidden under row security), whose
 * definition names the column. Null when that is not one writable field of the form.
 */
export async function duplicateField(
  actor: Actor,
  error: RecordError,
  schema: Pick<ModelSchema, "fields">,
): Promise<ResolvedField | null> {
  const cause = error.cause as { constraint_name?: unknown } | undefined;
  const name = typeof cause?.constraint_name === "string" ? cause.constraint_name : "";
  if (name === "") return null;
  const [index] = await withActor(
    actor,
    (tx) => tx<{ definition: string }[]>`
      select pg_get_indexdef(c.oid) as definition from pg_class c
      where c.relname = ${name} and c.relnamespace = 'app'::regnamespace and c.relkind = 'i'
    `,
  );
  const column = index ? uniqueColumn(index.definition) : null;
  if (!column) return null;
  return (
    schema.fields.find(
      (field) =>
        field.writable && field.storage.kind === "column" && field.storage.column === column,
    ) ?? null
  );
}

/**
 * A save refused because the record changed meanwhile (J06): who saved it last, when the actor
 * may read the record's history — the form keeps what the person typed and offers a reload.
 */
async function staleState(
  engine: Engine,
  actor: Actor,
  subject: string,
  id: string,
  context: ViewContext,
): Promise<SaveFormState> {
  let who: string | null = null;
  try {
    const page = await engine.timeline.page(actor, {
      subject,
      recordId: id,
      filter: "changes",
      cursor: null,
      limit: 1,
    });
    const last = page.items[0];
    if (last && last.source === "change") {
      who = (last.userId ? page.people.get(last.userId) : null) ?? last.keyName ?? null;
    }
  } catch {
    // No history to read (a model without a timeline, no right): the message without a name.
  }
  return {
    status: "error",
    stale: true,
    formError: who ? context.t("views.form.staleBy", { name: who }) : context.t("views.form.stale"),
  };
}

/**
 * Deletes one record from its page: a soft delete through the record service (the delete level,
 * checked by the service and again by the database's soft-delete guard), one operation, undoable.
 */
export async function deleteRecordFromView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<DeleteState> {
  const target = z.strictObject({ subject: z.string().max(64), id: z.uuid() }).safeParse(input);
  if (!target.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await engine.records.remove(actor, target.data.subject, target.data.id);
    return { status: "deleted", operationId: result.operationId };
  } catch (error) {
    return { status: "error", message: errorText(error, context) };
  }
}

const ownSubjectSchema = z.string().max(64);

/**
 * Saves the signed-in person's own record from a form (My profile): only the fields the model
 * lets a person change on their own record (`selfEdit`), through the record service's
 * `saveOwn` — no write on the model needed, one operation, undoable by the person.
 */
export async function saveOwnRecordFromForm(
  engine: Engine,
  actor: Actor,
  formData: FormData,
  context: ViewContext,
): Promise<SaveFormState> {
  const subject = ownSubjectSchema.safeParse(formData.get("__subject"));
  const definition = subject.success ? engine.models.get(subject.data) : undefined;
  if (!subject.success || !definition?.selfEdit) {
    return { status: "error", formError: context.t("views.errors.generic") };
  }
  const allowed = new Set(definition.selfEdit.fields);
  const fields = engine.models
    .builtinFields(subject.data)
    .filter((field) => allowed.has(field.key) && field.writable);
  try {
    const { values, fieldErrors } = readFormValues(fields, formData, context);
    if (Object.keys(fieldErrors).length > 0) {
      return { status: "error", fieldErrors, formError: context.t("errors.records.invalid") };
    }
    const result = await engine.records.saveOwn(actor, subject.data, values);
    if (!result.changed) return { status: "unchanged", operationId: null, savedAt: Date.now() };
    return { status: "saved", operationId: result.operationId, savedAt: Date.now() };
  } catch (error) {
    return saveErrorState(error, context);
  }
}

// --- Undo ------------------------------------------------------------------------------------

/**
 * Field changes of a stored-column diff for people, as history shows them (core/audit/describe):
 * labels, values in the active language, related records by their names (`relationTitles`),
 * history columns labelled or hidden; fields the actor cannot see are counted, not shown.
 */
function describeChanges(
  engine: Engine,
  subject: string,
  schema: ModelSchema,
  changes: readonly FieldChange[],
  context: ViewContext & { readonly relationTitles: ReadonlyMap<string, string> },
): UndoChangeView[] {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const change of changes) {
    before[change.field] = change.before;
    after[change.field] = change.after;
  }
  const rows = describeEntry(
    { action: "update", before, after, changedFields: changes.map((change) => change.field) },
    describeModelOf(engine, subject, schema),
    { ...context, deletedLabel: context.t("audit.deletedAt") },
  );
  return rows.map((row) => ({
    field: row.label,
    current: row.before || "—",
    restored: row.after || "—",
  }));
}

/**
 * The rows of a record an undo adds: reference fields as "<model> <title>" (the field naming the
 * model left out), and no row for a value it does not have.
 */
function addedChanges(
  engine: Engine,
  schema: ModelSchema,
  raw: readonly FieldChange[],
  rows: readonly UndoChangeView[],
  relationTitles: ReadonlyMap<string, string>,
  context: ViewContext,
): UndoChangeView[] {
  const after = new Map(raw.map((change) => [change.field, change.after]));
  const columnOf = (key: string) => {
    const field = schema.field(key);
    return field?.storage.kind === "column" ? field.storage.column : key;
  };
  const replaced = new Map<string, string>();
  const dropped = new Set<string>();
  for (const field of schema.fields) {
    if (field.type !== "text" || !field.reference) continue;
    const id = after.get(columnOf(field.key));
    const subject = after.get(columnOf(field.reference));
    const title = typeof id === "string" ? (relationTitles.get(id) ?? "") : "";
    const reference = referenceView(
      engine.models,
      field,
      { [field.key]: id, [field.reference]: subject },
      title,
      context,
    );
    const referenceField = schema.field(field.reference);
    if (referenceField) dropped.add(context.label(referenceField.label));
    if (reference) replaced.set(context.label(field.label), reference.text);
    else dropped.add(context.label(field.label));
  }
  return rows
    .filter((row) => !dropped.has(row.field) || replaced.has(row.field))
    .map((row) => ({ ...row, current: "", restored: replaced.get(row.field) ?? row.restored }))
    .filter((row) => row.restored !== "" && row.restored !== "—");
}

/** Label of a stored column or of a custom field (`custom.<key>`, core/changes/undo). */
function fieldLabel(
  schema: ModelSchema,
  name: string,
  context: ViewContext,
  definition: Pick<ModelDefinition, "dataColumns" | "historyColumns"> = {},
): string {
  const data = definition.dataColumns?.[name];
  if (data) return context.label(data.label);
  const history = definition.historyColumns?.[name];
  if (history && history !== "hidden") return context.label(history.label);
  const field = name.startsWith("custom.")
    ? schema.custom.find(
        (candidate) =>
          candidate.storage.kind === "custom" && candidate.storage.key === name.slice(7),
      )
    : schema.fields.find(
        (candidate) => candidate.storage.kind === "column" && candidate.storage.column === name,
      );
  return field ? context.label(field.label) : name;
}

const operationIdSchema = z.uuid();

/** The undo preview of an operation, for the confirmation dialog (design.md 13.3). */
export async function previewUndoForView(
  engine: Engine,
  actor: Actor,
  operationId: unknown,
  context: ViewContext,
): Promise<UndoPreviewView> {
  const id = operationIdSchema.safeParse(operationId);
  if (!id.success) return { status: "refused", message: context.t("views.errors.generic") };
  let preview: UndoPreviewResult;
  try {
    preview = await engine.changes.previewUndo(actor, id.data);
  } catch (error) {
    return { status: "refused", message: errorText(error, context) };
  }
  if (!preview.token || preview.count === 0) {
    return { status: "nothing", message: context.t("changes.undo.nothingLeft") };
  }
  const schemas = new Map<string, ModelSchema>();
  const schemaOf = async (subject: string) => {
    if (!schemas.has(subject))
      schemas.set(subject, await engine.resolver.getModelSchema(subject, actor));
    return schemas.get(subject) as ModelSchema;
  };
  const items = [];
  for (const item of preview.items) {
    // A record the operation created goes away: said by its name, not as empty values (L02).
    if (item.op === "cancel_create") {
      const model = engine.models.get(item.subject)
        ? context.label((await schemaOf(item.subject)).label.singular)
        : "";
      items.push({
        title: context.t("views.undo.removed", {
          title: [model, item.title ?? ""].filter((part) => part !== "").join(" "),
        }),
        removed: true,
        changes: [],
      });
      continue;
    }
    // Custom field definitions are not a model with a schema: their own describer labels them.
    if (item.subject === CUSTOM_FIELD_SUBJECT) {
      items.push({
        title: item.title ?? context.t("customFields.singular"),
        changes: describeDefinitionChanges(item.changes, context).map((change) => ({
          field: change.field,
          current: change.before,
          restored: change.after,
        })),
      });
      continue;
    }
    // Notes are not a model either: their text and deletion, in words.
    if (item.subject === NOTE_SUBJECT) {
      items.push({
        title: item.title ?? context.t("timeline.note.singular"),
        changes: describeNoteChanges(item.changes, context).map((change) => ({
          field: change.field,
          current: change.before || "—",
          restored: change.after || "—",
        })),
      });
      continue;
    }
    const schema = await schemaOf(item.subject);
    // Related records by their names (a product, a customer), as the actor may read them.
    const relationTitles = await engine.data.storedRelationTitles(actor, item.subject, [
      Object.fromEntries(item.changes.map((change) => [change.field, change.before])),
      Object.fromEntries(item.changes.map((change) => [change.field, change.after])),
    ]);
    const changes = describeChanges(engine, item.subject, schema, item.changes, {
      ...context,
      relationTitles,
    });
    // A record the undo adds (the opposite of an append-only stock move): not a restore of
    // earlier values, so it is shown as what it adds, field by field (user testing L) — its
    // source document by name ("Pedido P2026-0016"), empty values left out.
    items.push(
      item.op === "create"
        ? {
            title: context.t("views.undo.added", { model: context.label(schema.label.singular) }),
            added: true,
            changes: addedChanges(engine, schema, item.changes, changes, relationTitles, context),
          }
        : { title: item.title ?? context.label(schema.label.singular), changes },
    );
  }
  const overwrites = [];
  for (const warning of preview.overwrites.slice(0, 10)) {
    if (warning.subject === CUSTOM_FIELD_SUBJECT) {
      overwrites.push({
        title: warning.title ?? context.t("customFields.singular"),
        fields: warning.fields.map((column) => context.t(`customFields.columns.${column}`)),
      });
      continue;
    }
    if (warning.subject === NOTE_SUBJECT) {
      overwrites.push({
        title: warning.title ?? context.t("timeline.note.singular"),
        fields: describeNoteChanges(
          warning.fields.map((field) => ({ field, before: null, after: null })),
          context,
        ).map((change) => change.field),
      });
      continue;
    }
    const schema = await schemaOf(warning.subject);
    overwrites.push({
      title: warning.title ?? context.label(schema.label.singular),
      fields: warning.fields
        .filter((name) => engine.models.get(warning.subject)?.historyColumns?.[name] !== "hidden")
        .map((name) => fieldLabel(schema, name, context, engine.models.get(warning.subject))),
    });
  }
  const notes = [
    ...new Set(
      preview.sideEffects.map((effect) => context.t(effect.messageKey, { ...effect.params })),
    ),
  ];
  return {
    status: "ready",
    token: preview.token,
    count: preview.count,
    expiresAt: preview.expiresAt?.toISOString(),
    items,
    overwrites,
    ...(notes.length > 0 ? { notes } : {}),
  };
}

const applySchema = z.strictObject({
  token: z.string().min(16).max(200),
  count: z.number().int().min(1).max(100_000),
});

/** Applies a previewed undo with its token and exact count (13.1). */
export async function applyUndoForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<ApplyUndoState> {
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await engine.changes.apply(actor, parsed.data.token, parsed.data.count);
    if (result.status !== "applied") {
      // "Partly" only when something was undone; otherwise why not, when the refusal says it.
      if (result.applied > 0) return { status: "error", message: context.t("views.undo.partial") };
      const reason = result.failed.find((item) => item.reason !== batchFailedKey)?.reason;
      return {
        status: "error",
        message: reason
          ? context.t("views.undo.failedBecause", { reason: context.t(reason) })
          : context.t("views.undo.failed"),
      };
    }
    return {
      status: "applied",
      message: context.t("views.undo.done", { count: result.applied }),
      records: result.written.slice(0, 500).map((item) => ({
        subject: item.subject,
        id: item.id,
        action: item.action,
        ...(item.version ? { version: item.version } : {}),
      })),
    };
  } catch (error) {
    return { status: "error", message: errorText(error, context) };
  }
}
