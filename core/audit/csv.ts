// CSV export of the audit log (DIRECTRICES 5.4, 14.2): the current filter and order, all pages up
// to AUDIT_CSV_MAX_ROWS, streamed. Headers, labels and changed fields in the active language;
// times as local wall time in the company zone (what the page shows); separator and decimal mark
// of the language (core/fields/csv); every cell holding text a person or a key could write
// (names, record titles, key names) is escaped against formula injection and quoted when needed.
import "server-only";

import type { Actor } from "../db";
import { DataError } from "../data/errors";
import { listInputFromSearchParams } from "../data/query";
import type { Engine } from "../engine";
import {
  CSV_BOM,
  csvDateTime,
  csvFileName,
  csvFormatOf,
  csvLine,
  defaultCsvFormat,
  type CsvFormat,
} from "../fields/csv";
import { logger } from "../logger";
import type { ModelSchema } from "../models/resolver";
import { PermissionError } from "../permissions/errors";
import { csvStreamResponse, jsonError } from "../views/csv-stream";
import type { ViewContext } from "../views/format";

import { CUSTOM_FIELD_SUBJECT } from "../custom-fields/types";
import { NOTE_SUBJECT } from "../timeline/types";

import type { AuditRow } from "./service";
import { changedFieldLabels, visibleChangedFields, type DescribeModel } from "./describe";
import {
  actorText,
  describeModelOf,
  recordName,
  subjectLabel,
  summaryText,
  summaryFieldLabels,
  type SummaryFieldLabel,
} from "./view";

const log = logger.child({ area: "audit-export" });

const columns = [
  "time",
  "actorType",
  "actor",
  "key",
  "operation",
  "subject",
  "record",
  "recordId",
  "action",
  "fields",
] as const;
/** Cells of user text (escaped); times, ids and our own labels are not. */
const textual = [false, false, true, true, true, false, true, false, false, true];

/** One CSV line of an entry; `fields`: the labels of its changed fields this actor may see. */
export function auditCsvCells(
  row: AuditRow,
  people: ReadonlyMap<string, string>,
  subjectLabel: string,
  fields: readonly string[],
  context: ViewContext,
  fieldLabel?: SummaryFieldLabel,
  format: CsvFormat = defaultCsvFormat,
): string[] {
  return [
    csvDateTime(row.createdAt, format),
    context.t(`audit.actorTypes.${row.actorType}`),
    actorText(row, people, context),
    row.keyName ?? "",
    summaryText(row, context, fieldLabel),
    subjectLabel,
    row.title ? recordName(row.title) : "",
    row.recordId,
    context.t(`audit.actions.${row.action}`),
    fields.join(", "),
  ];
}

/** Columns of a note or a custom field definition: as the drawer names them, not by column. */
const ownColumns: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [NOTE_SUBJECT]: {
    body: "timeline.note.text",
    mentions: "timeline.note.mentions",
    deleted_at: "audit.deletedAt",
  },
  [CUSTOM_FIELD_SUBJECT]: {
    key: "customFields.columns.key",
    type: "customFields.columns.type",
    labels: "customFields.columns.labels",
    help: "customFields.columns.help",
    required: "customFields.columns.required",
    default_value: "customFields.columns.default_value",
    options: "customFields.columns.options",
    show_in_list: "customFields.columns.show_in_list",
    searchable: "customFields.columns.searchable",
    archived_at: "customFields.columns.archived_at",
    deleted_at: "customFields.columns.deleted_at",
  },
};

/**
 * The changed columns of a note or a custom field definition (not models: no schema) in the
 * person's language; bookkeeping (the record and model a note is on, a position) left out.
 */
export function ownFieldLabels(
  subject: string,
  columns: readonly string[],
  context: Pick<ViewContext, "t">,
): string[] {
  const labels = ownColumns[subject] ?? {};
  return columns.flatMap((column) => (labels[column] ? [context.t(labels[column])] : []));
}

function refuse(error: unknown, context: ViewContext): Response {
  if (error instanceof PermissionError) {
    return jsonError(403, "forbidden", context.t("errors.permissions.forbidden"));
  }
  if (error instanceof DataError) {
    return jsonError(400, "invalid_query", context.t("errors.data.invalidQuery"));
  }
  log.error("audit export failed", { error });
  return jsonError(500, "server_error", context.t("views.errors.generic"));
}

export async function auditCsvResponse(
  engine: Engine,
  actor: Actor,
  params: URLSearchParams,
  context: ViewContext,
): Promise<Response> {
  const filename = csvFileName(context.t("audit.fileName"), "audit");
  const format = csvFormatOf(context.locale, context.timeZone);
  const labels = {
    ...context,
    deletedLabel: context.t("audit.deletedAt"),
    customLabel: context.t("audit.customFields"),
  };
  return csvStreamResponse(
    filename,
    async (write) => {
      // `people` checks the `audit` capability before anything is written.
      const people = await engine.audit.people(actor);
      // Per subject: its label, and what may be named of its changes (as the drawer).
      const subjects = new Map<
        string,
        {
          label: string;
          model: DescribeModel | null;
          excluded: string[];
          fieldLabel: SummaryFieldLabel;
        }
      >();
      const subjectOf = async (subject: string) => {
        let found = subjects.get(subject);
        if (!found) {
          const schema: ModelSchema | null = await engine.resolver
            .getModelSchema(subject, actor)
            .catch(() => null);
          found = {
            label: subjectLabel(subject, schema, context),
            model: describeModelOf(engine, subject, schema),
            fieldLabel: summaryFieldLabels(schema, context),
            excluded: await engine.audit.excludedColumns(actor, subject),
          };
          subjects.set(subject, found);
        }
        return found;
      };
      let header = false;
      const writeHeader = () => {
        if (header) return;
        header = true;
        write(
          CSV_BOM +
            csvLine(
              columns.map((column) => context.t(`audit.csv.${column}`)),
              columns.map(() => true),
              format,
            ),
        );
      };
      const input = listInputFromSearchParams(params);
      // A bad query is refused before the header (strict validation inside `each`).
      const count = await engine.audit.each(actor, input, async (rows) => {
        writeHeader();
        let chunk = "";
        for (const row of rows) {
          const subject = await subjectOf(row.subject);
          const fields =
            row.subject === NOTE_SUBJECT || row.subject === CUSTOM_FIELD_SUBJECT
              ? ownFieldLabels(row.subject, row.changedFields, context)
              : changedFieldLabels(
                  visibleChangedFields(row.changedFields, subject.model, subject.excluded),
                  subject.model,
                  labels,
                );
          chunk += csvLine(
            auditCsvCells(row, people, subject.label, fields, context, subject.fieldLabel, format),
            textual,
            format,
          );
        }
        write(chunk);
      });
      writeHeader();
      return count;
    },
    (error) => refuse(error, context),
    "audit",
  );
}
