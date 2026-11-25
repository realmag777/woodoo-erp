// What a record's timeline shows (DIRECTRICES 3.6, 4.1, 4.4, 12; docs/design.md 11.3, 13.3): each
// entry's actor (a person, an agent or integration key with its owner, the system), what happened
// in words, before → after per field — labels from the effective schema, values in the active
// language, and only fields the actor may see (core/audit/describe.ts: no bookkeeping, excluded,
// secret-named or `visibleTo`-hidden field reaches the browser) —, notes as text segments, and
// whether the entry's operation may be undone or the note edited or deleted.
import "server-only";

import { actorText, describeModelOf, undoAvailable } from "../audit/view";
import { describeEntry, type DescribeModel } from "../audit/describe";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ModelSchema } from "../models/resolver";
import { logger, type Logger } from "../logger";
import { can } from "../permissions/can";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { ViewContext } from "../views/format";

import { decodeCursor } from "./cursor";
import { noteSegments } from "./linkify";
import type { TimelineChangeRow, TimelineData, TimelineItem, TimelineNoteRow } from "./service";
import {
  NOTE_EDIT_WINDOW_MS,
  timelineFilters,
  type TimelineEntryView,
  type TimelineFilter,
  type TimelinePageView,
} from "./types";

export interface TimelinePageInput {
  readonly subject: string;
  readonly recordId: string;
  readonly filter?: unknown;
  readonly cursor?: unknown;
}

/** The translation of `key`, or null when no catalog has it (the translator returns the key). */
export function translatedOrNull(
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

export function parseFilter(value: unknown): TimelineFilter {
  return timelineFilters.includes(value as TimelineFilter) ? (value as TimelineFilter) : "all";
}

/** What happened in a change entry, in words. */
export function changeSummaryKey(
  row: Pick<TimelineChangeRow, "action" | "operationKind" | "changedFields" | "before" | "after">,
  statusColumn: string | null,
): string {
  if (row.operationKind === "undo") return "timeline.summary.undone";
  if (row.action === "insert") return "timeline.summary.created";
  if (row.action === "delete") return "timeline.summary.removed";
  if (row.changedFields.includes("deleted_at")) {
    return row.after?.deleted_at ? "timeline.summary.deleted" : "timeline.summary.restored";
  }
  if (statusColumn && row.changedFields.includes(statusColumn)) {
    return "timeline.summary.status";
  }
  return "timeline.summary.updated";
}

/** The column of the model's status field, or null. */
function statusColumnOf(schema: ModelSchema): string | null {
  const field = schema.statusField ? schema.field(schema.statusField) : undefined;
  return field && field.storage.kind === "column" ? field.storage.column : null;
}

function changeView(
  row: TimelineChangeRow,
  data: TimelineData,
  model: DescribeModel | null,
  statusColumn: string | null,
  actor: Actor,
  mayUndo: boolean,
  context: ViewContext,
): Omit<TimelineEntryView, "key" | "at" | "exact"> {
  const summaryKey = changeSummaryKey(row, statusColumn);
  // A creation is the record itself (its fields are on the page); a delete or restore says so.
  const rows =
    row.action === "insert"
      ? []
      : describeEntry(
          row,
          model,
          { ...context, deletedLabel: context.t("audit.deletedAt") },
          data.excluded,
        ).filter((change) => change.name !== "deleted_at");
  return {
    kind: "change",
    actorType: row.actorType,
    actor: actorText(row, data.people, context),
    summary: context.t(summaryKey),
    changes: rows.map((change) => ({
      label: change.label,
      before: change.before,
      after: change.after,
    })),
    undoOperationId: undoAvailable(
      {
        operationId: row.operationId,
        kind: row.operationKind,
        status: row.operationStatus,
        undone: row.operationUndone,
        operationUserId: row.userId,
        operationKeyId: row.actorType === "human" ? null : row.keyName,
      },
      actor,
      mayUndo,
    )
      ? row.operationId
      : null,
  };
}

function noteView(
  row: TimelineNoteRow,
  data: TimelineData,
  actor: Actor,
  now: number,
  context: ViewContext,
): Omit<TimelineEntryView, "key" | "at" | "exact"> {
  const mentions = row.mentions.flatMap((id) => {
    const name = data.people.get(id);
    return name ? [{ id, name }] : [];
  });
  const until = Date.parse(row.createdAt) + NOTE_EDIT_WINDOW_MS;
  const own = actor.kind === "human" && row.createdBy === actor.userId && now < until;
  return {
    kind: "note",
    actorType: "human",
    actor: (row.createdBy && data.people.get(row.createdBy)) || context.t("audit.unknownPerson"),
    summary: context.t("timeline.summary.note"),
    changes: [],
    note: {
      id: row.id,
      segments: noteSegments(row.body, mentions),
      edited: row.edited,
      canEdit: own,
      canDelete: own || data.admin,
      ...(own ? { body: row.body, mentions, editableUntil: new Date(until).toISOString() } : {}),
    },
    undoOperationId: null,
  };
}

/** One page of the timeline for the browser. */
export async function timelinePageView(
  engine: Engine,
  actor: Actor,
  input: TimelinePageInput,
  context: ViewContext,
  now: number = Date.now(),
): Promise<TimelinePageView> {
  const data = await engine.timeline.page(actor, {
    subject: input.subject,
    recordId: input.recordId,
    filter: parseFilter(input.filter),
    cursor: input.cursor ? decodeCursor(input.cursor) : null,
  });
  const [schema, mayUndo] = await Promise.all([
    engine.resolver.getModelSchema(input.subject, actor),
    can(actor, "undo", "write"),
  ]);
  const model = describeModelOf(engine, input.subject, schema);
  const statusColumn = statusColumnOf(schema);

  const entries = data.items.flatMap((item: TimelineItem): TimelineEntryView[] => {
    const base = {
      key: item.key,
      at: item.at,
      exact: context.formatters.dateTime(item.at),
    };
    if (item.source === "change") {
      return [{ ...base, ...changeView(item, data, model, statusColumn, actor, mayUndo, context) }];
    }
    if (item.source === "note") return [{ ...base, ...noteView(item, data, actor, now, context) }];
    // A module entry without a translation is left out rather than shown as a key (4.1).
    const summary = translatedOrNull(context, item.summaryKey, { ...item.summaryParams });
    if (summary === null) return [];
    return [
      {
        ...base,
        kind: "module",
        actorType: "system",
        actor: "",
        summary,
        changes: [],
        undoOperationId: null,
      },
    ];
  });
  return { entries, nextCursor: data.next };
}

/**
 * The first page for the record page, or null when it could not be read (the panel then shows its
 * error state). A refusal (no such record, no access) is expected and logged at info; anything
 * else is a fault, logged at error.
 */
export async function firstTimelinePage(
  engine: Engine,
  actor: Actor,
  subject: string,
  recordId: string,
  context: ViewContext,
  log: Pick<Logger, "info" | "error"> = logger,
): Promise<TimelinePageView | null> {
  try {
    return await timelinePageView(engine, actor, { subject, recordId }, context);
  } catch (error) {
    if (error instanceof RecordError || error instanceof PermissionError) {
      log.info("timeline first page refused", { subject, code: error.code });
    } else {
      log.error("timeline first page failed", { subject, error });
    }
    return null;
  }
}
