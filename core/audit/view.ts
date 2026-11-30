// What the audit page shows (DIRECTRICES 3.4, 3.6, 4.1, 4.4; docs/design.md 11.2, 13.3): list rows
// and the detail of one entry, labelled and formatted in the active language — who (a person,
// or a key and its owner), what kind of actor, the operation in words, the model and the record
// (with a link when the model has a record page the person may open), before → after per field,
// and whether the operation may be undone from here.
import "server-only";

import { describeDefinitionChanges } from "../custom-fields/describe";
import { CUSTOM_FIELD_SUBJECT } from "../custom-fields/types";
import type { Actor } from "../db";
import { listInputFromSearchParams, searchParamsOf } from "../data/query";
import type { Engine } from "../engine";
import { formatDateText } from "../fields/dates";
import { hasOptionSource } from "../fields/option-sources";
import type { ModelSchema } from "../models/resolver";
import { can } from "../permissions/can";
import { describeNoteChanges } from "../timeline/describe-note";
import { NOTE_SUBJECT } from "../timeline/types";
import type { ViewContext } from "../views/format";

import { describeEntry, isHiddenColumn, type ChangeRow, type DescribeModel } from "./describe";
import {
  actorTypes,
  type ActorType,
  type AuditAction,
  type AuditFilterApplied,
  type AuditQuery,
} from "./query";
import type { AuditEntry, AuditRow } from "./service";

export interface AuditRowView {
  readonly id: string;
  readonly time: string;
  readonly timeIso: string;
  readonly actorType: ActorType;
  readonly actorTypeLabel: string;
  readonly actor: string;
  readonly summary: string;
  readonly subjectLabel: string;
  readonly record: string;
  readonly recordHref: string | null;
  readonly action: AuditAction;
  readonly actionLabel: string;
}

export interface AuditEntryView extends AuditRowView {
  readonly changes: readonly ChangeRow[];
  readonly operationId: string | null;
  readonly operationStatus: string | null;
  /** The operation the drawer may offer to undo (preview → confirm), or null. */
  readonly undoOperationId: string | null;
}

export interface AuditChoice {
  readonly value: string;
  readonly label: string;
}

export interface AuditListView {
  readonly query: AuditQuery;
  readonly rows: readonly AuditRowView[];
  readonly total: number;
  readonly choices: {
    readonly users: readonly AuditChoice[];
    readonly subjects: readonly AuditChoice[];
    readonly actors: readonly AuditChoice[];
    readonly kinds: readonly AuditChoice[];
  };
  /** Chip text per applied filter, in the query's order. */
  readonly chips: readonly { readonly filter: AuditFilterApplied; readonly text: string }[];
}

const summaryKeyPattern = /^[a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/;
const knownKinds = new Set(["save", "bulk", "undo", "custom_field", "profile_self"]);
const knownStatuses = new Set(["applying", "applied", "partial", "failed", "undone"]);

/** Translation, or null when the catalog has no such key (next-intl returns the key itself). */
function translated(
  context: Pick<ViewContext, "t">,
  key: string,
  params?: Record<string, string | number>,
): string | null {
  try {
    const text = context.t(key, params);
    return text === key || text.endsWith(key) ? null : text;
  } catch {
    return null;
  }
}

/** A field's label for summaries: in the viewer's language, null for a field they do not see. */
export type SummaryFieldLabel = (key: string) => string | null;

/** Labels of a model's fields as `schema` shows them to its viewer (hidden fields: null). */
export function summaryFieldLabels(
  schema: Pick<ModelSchema, "field"> | null,
  context: Pick<ViewContext, "label">,
): SummaryFieldLabel {
  return (key) => {
    const field = schema?.field(key);
    return field ? context.label(field.label) : null;
  };
}

/**
 * The operation in words: its stored summary, else what happened to the record. A summary that
 * names fields (`fields`: keys of the operation's model) gets their labels from `fieldLabel` as
 * its `{fields}` parameter — in the viewer's language, and only the fields the viewer may see;
 * when none is left, "fields you cannot see". A stored `fields` text parameter (older rows)
 * is used as it is.
 */
export function summaryText(
  row: Pick<AuditRow, "summary" | "action">,
  context: Pick<ViewContext, "t">,
  fieldLabel?: SummaryFieldLabel,
): string {
  const key = row.summary?.key;
  if (typeof key === "string" && summaryKeyPattern.test(key)) {
    const raw = row.summary?.params;
    const params = Object.fromEntries(
      Object.entries(raw && typeof raw === "object" ? raw : {}).filter(
        (entry): entry is [string, string | number] =>
          typeof entry[1] === "string" || typeof entry[1] === "number",
      ),
    );
    const fields = row.summary?.fields;
    if (Array.isArray(fields)) {
      const labels = fields
        .slice(0, 50)
        .map((field) => (typeof field === "string" && fieldLabel ? fieldLabel(field) : null))
        .filter((label): label is string => !!label);
      params.fields =
        labels.length > 0 ? labels.join(", ") : context.t("operations.summary.hiddenFields");
    }
    const text = translated(context, key, params);
    if (text) return text;
  }
  const fallback = { insert: "created", update: "updated", delete: "deleted" }[row.action];
  return context.t(`operations.summary.${fallback}`);
}

/** Who acted: a person's name; for a key, its name and its owner; the system. */
export function actorText(
  row: Pick<AuditRow, "actorType" | "userId" | "keyName">,
  people: ReadonlyMap<string, string>,
  context: Pick<ViewContext, "t">,
): string {
  if (row.actorType === "system") return context.t("audit.actorTypes.system");
  const person = (row.userId && people.get(row.userId)) || context.t("audit.unknownPerson");
  if (row.actorType === "human") return person;
  return context.t("audit.keyOf", { key: row.keyName ?? "—", person });
}

/**
 * An operation kind in words: the core's from its catalog; a module's (`<module>_<name>`, e.g.
 * `inventory_adjust`) from the module's catalog, key `<module>.kinds.<kind>`; else the kind.
 */
export function kindLabel(kind: string, context: Pick<ViewContext, "t">): string {
  if (knownKinds.has(kind)) return context.t(`audit.kinds.${kind}`);
  const owner = /^([a-z][a-z0-9]*)_[a-z0-9_]+$/.exec(kind)?.[1];
  return (owner && translated(context, `${owner}.kinds.${kind}`)) || kind;
}

export function statusLabel(status: string | null, context: Pick<ViewContext, "t">): string | null {
  return status && knownStatuses.has(status) ? context.t(`audit.statuses.${status}`) : null;
}

/**
 * May the drawer offer "Undo operation"? The operation must be finished (applied or partial),
 * not an undo, not undone; and the actor must hold `undo` — or be the author of their own
 * profile change (the self undo of core/changes). The undo preview checks everything again.
 */
export function undoAvailable(
  entry: Pick<
    AuditEntry,
    "operationId" | "kind" | "status" | "undone" | "operationUserId" | "operationKeyId"
  >,
  actor: Actor,
  mayUndo: boolean,
): boolean {
  if (!entry.operationId || !entry.kind || entry.kind === "undo" || entry.undone) return false;
  if (entry.status !== "applied" && entry.status !== "partial") return false;
  if (mayUndo) return true;
  return (
    actor.kind === "human" &&
    entry.kind === "profile_self" &&
    entry.operationUserId === actor.userId &&
    entry.operationKeyId === null
  );
}

/** A model's schema for the actor, or null (not a model, or of a disabled module). */
async function schemaOf(
  engine: Engine,
  actor: Actor,
  subject: string,
  cache: Map<string, Promise<ModelSchema | null>>,
): Promise<ModelSchema | null> {
  let found = cache.get(subject);
  if (!found) {
    found = engine.resolver.getModelSchema(subject, actor).catch(() => null);
    cache.set(subject, found);
  }
  return found;
}

/** A model's name; a note and a custom field by their own names; else the subject. */
export function subjectLabel(
  subject: string,
  schema: ModelSchema | null,
  context: ViewContext,
): string {
  if (schema) return context.label(schema.label.singular);
  if (subject === CUSTOM_FIELD_SUBJECT) return context.t("customFields.singular");
  if (subject === NOTE_SUBJECT) return context.t("timeline.note.singular");
  return subject;
}

/** A record's name on one line and short (a note is named by the start of its text). */
export function recordName(title: string): string {
  const line = title.replace(/\s+/g, " ").trim();
  return line.length > RECORD_NAME_MAX ? `${line.slice(0, RECORD_NAME_MAX - 1)}…` : line;
}

const RECORD_NAME_MAX = 80;

async function rowView(
  row: AuditRow,
  schema: ModelSchema | null,
  people: ReadonlyMap<string, string>,
  context: ViewContext,
): Promise<AuditRowView> {
  const readable = schema?.access.read === true;
  return {
    id: row.id,
    time: context.formatters.dateTime(row.createdAt),
    timeIso: row.createdAt,
    actorType: row.actorType,
    actorTypeLabel: context.t(`audit.actorTypes.${row.actorType}`),
    actor: actorText(row, people, context),
    summary: summaryText(row, context, summaryFieldLabels(schema, context)),
    subjectLabel: subjectLabel(row.subject, schema, context),
    record: row.title ? recordName(row.title) : row.recordId,
    // A deleted record has no page to open.
    recordHref:
      readable && schema?.recordPath && row.action !== "delete"
        ? `${schema.recordPath}/${row.recordId}`
        : null,
    action: row.action,
    actionLabel: context.t(`audit.actions.${row.action}`),
  };
}

function chipText(
  filter: AuditFilterApplied,
  labels: Readonly<Record<string, ReadonlyMap<string, string>>>,
  context: ViewContext,
): string {
  const field = context.t(`audit.filters.${filter.field}`);
  const names = labels[filter.field];
  const value =
    filter.field === "time"
      ? filter.raw.map((day) => formatDateText(day, context.locale)).join(", ")
      : filter.raw.map((raw) => names?.get(raw) ?? raw).join(", ");
  return context.t(`views.filters.chip.${filter.operator}`, { field, value });
}

/** The audit page's list: rows, total, filter choices and chips (requires `audit`). */
export async function auditListView(
  engine: Engine,
  actor: Actor,
  params: URLSearchParams,
  context: ViewContext,
): Promise<AuditListView> {
  const [page, people, choices] = await Promise.all([
    engine.audit.list(actor, listInputFromSearchParams(params), "lenient"),
    engine.audit.people(actor),
    engine.audit.choices(actor),
  ]);
  const schemas = new Map<string, Promise<ModelSchema | null>>();
  const rows = await Promise.all(
    page.rows.map(async (row) =>
      rowView(row, await schemaOf(engine, actor, row.subject, schemas), people, context),
    ),
  );
  // Only models the person may read are worth filtering by: other entries are not visible.
  const subjects: AuditChoice[] = [];
  for (const subject of choices.subjects) {
    if (!(await can(actor, subject, "read"))) continue;
    subjects.push({
      value: subject,
      label: subjectLabel(subject, await schemaOf(engine, actor, subject, schemas), context),
    });
  }
  const users = [...people].map(([value, label]) => ({ value, label }));
  const actors = actorTypes.map((value) => ({
    value,
    label: context.t(`audit.actorTypes.${value}`),
  }));
  const kinds = choices.kinds.map((value) => ({ value, label: kindLabel(value, context) }));
  const labels = {
    user: new Map(users.map((choice) => [choice.value, choice.label])),
    subject: new Map(subjects.map((choice) => [choice.value, choice.label])),
    actor: new Map(actors.map((choice) => [choice.value, choice.label])),
    kind: new Map(kinds.map((choice) => [choice.value, choice.label])),
  };
  return {
    query: page.query,
    rows,
    total: page.total,
    choices: { users, subjects, actors, kinds },
    chips: page.query.filters.map((filter) => ({
      filter,
      text: chipText(filter, labels, context),
    })),
  };
}

/** What describing an entry needs of its model for this actor; null when it is not a model. */
export function describeModelOf(
  engine: Pick<Engine, "models">,
  subject: string,
  schema: ModelSchema | null,
): DescribeModel | null {
  const definition = engine.models.get(subject);
  if (!schema || !definition) return null;
  return {
    // A choice whose options come from the data (a tax rate, `optionsFrom`) takes them from the
    // schema, which loaded them: its values show by their names, not their ids.
    builtin: engine.models
      .builtinFields(subject)
      .map((field) => (hasOptionSource(field) ? (schema.field(field.key) ?? field) : field)),
    visible: new Set(schema.fields.map((field) => field.key)),
    custom: schema.custom,
    ...(definition.dataColumns ? { dataColumns: definition.dataColumns } : {}),
    ...(definition.historyColumns ? { historyColumns: definition.historyColumns } : {}),
    idColumn: schema.idColumn,
  };
}

/** The changes of an entry about a custom field definition (its own describer). */
function definitionChanges(entry: AuditEntry, context: ViewContext): ChangeRow[] {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  const columns =
    entry.action === "update"
      ? entry.changedFields
      : Object.keys(entry.action === "insert" ? after : before);
  const changes = columns
    .filter((column) => !isHiddenColumn(column))
    .map((field) => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
  return describeDefinitionChanges(changes, context).map((change) => ({
    name: change.field,
    label: change.field,
    before: change.before,
    after: change.after,
    unknown: false,
  }));
}

/** The changes of an entry about a note: its text and deletion. */
function noteChanges(entry: AuditEntry, context: ViewContext): ChangeRow[] {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  const columns =
    entry.action === "update"
      ? entry.changedFields
      : Object.keys(entry.action === "insert" ? after : before);
  return describeNoteChanges(
    columns.map((field) => ({ field, before: before[field] ?? null, after: after[field] ?? null })),
    context,
  ).map((change) => ({
    name: change.field,
    label: change.field,
    before: change.before,
    after: change.after,
    unknown: false,
  }));
}

/** One entry for the drawer, or null when it does not exist or is not the actor's to read. */
export async function auditEntryView(
  engine: Engine,
  actor: Actor,
  id: string,
  context: ViewContext,
): Promise<AuditEntryView | null> {
  const entry = await engine.audit.get(actor, id);
  if (!entry) return null;
  const [people, excluded, mayUndo] = await Promise.all([
    engine.audit.people(actor),
    engine.audit.excludedColumns(actor, entry.subject),
    can(actor, "undo", "write"),
  ]);
  const schema = await schemaOf(engine, actor, entry.subject, new Map());
  // Related records by their names (a customer, a product), as the actor may read them.
  const relationTitles = schema
    ? await engine.data.storedRelationTitles(actor, entry.subject, [entry.before, entry.after])
    : new Map<string, string>();
  const changes =
    entry.subject === CUSTOM_FIELD_SUBJECT
      ? definitionChanges(entry, context)
      : entry.subject === NOTE_SUBJECT
        ? noteChanges(entry, context)
        : describeEntry(
            entry,
            describeModelOf(engine, entry.subject, schema),
            { ...context, relationTitles, deletedLabel: context.t("audit.deletedAt") },
            excluded,
          );
  return {
    ...(await rowView(entry, schema, people, context)),
    changes,
    operationId: entry.operationId,
    operationStatus: statusLabel(entry.undone ? "undone" : entry.status, context),
    undoOperationId: undoAvailable(entry, actor, mayUndo) ? entry.operationId : null,
  };
}

/** The page URL of a query (filters, sort, page), optionally with an entry open. */
export function auditHref(
  basePath: string,
  query: Pick<AuditQuery, "q" | "filters" | "direction" | "page" | "pageSize">,
  entry?: string,
): string {
  const params = searchParamsOf({
    q: query.q,
    filters: query.filters,
    sort: query.direction === "asc" ? { field: "time", direction: "asc" } : null,
    page: query.page,
    pageSize: query.pageSize,
  });
  if (entry) params.set("entry", entry);
  const text = params.toString();
  return text ? `${basePath}?${text}` : basePath;
}
