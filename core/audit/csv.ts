// CSV export of the audit log (DIRECTRICES 5.4, 14.2): the current filter and order, all pages up
// to AUDIT_CSV_MAX_ROWS, streamed. Headers and labels in the active language; times as ISO
// instants in UTC; every cell holding text a person or a key could write (names, record titles,
// key names) is escaped against formula injection and quoted when needed.
import "server-only";

import type { Actor } from "../db";
import { DataError } from "../data/errors";
import { listInputFromSearchParams } from "../data/query";
import type { Engine } from "../engine";
import { CSV_BOM, csvLine } from "../fields/csv";
import { logger } from "../logger";
import type { ModelSchema } from "../models/resolver";
import { PermissionError } from "../permissions/errors";
import { csvStreamResponse, jsonError } from "../views/csv-stream";
import type { ViewContext } from "../views/format";

import type { AuditRow } from "./service";
import { visibleChangedFields, type DescribeModel } from "./describe";
import {
  actorText,
  describeModelOf,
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

/** One CSV line of an entry; `fields`: its changed columns this actor may see named. */
export function auditCsvCells(
  row: AuditRow,
  people: ReadonlyMap<string, string>,
  subjectLabel: string,
  fields: readonly string[],
  context: ViewContext,
  fieldLabel?: SummaryFieldLabel,
): string[] {
  return [
    row.createdAt,
    context.t(`audit.actorTypes.${row.actorType}`),
    actorText(row, people, context),
    row.keyName ?? "",
    summaryText(row, context, fieldLabel),
    subjectLabel,
    row.title ?? "",
    row.recordId,
    context.t(`audit.actions.${row.action}`),
    fields.join("; "),
  ];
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
  const filename = `audit-${new Date().toISOString().slice(0, 10)}.csv`;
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
            label: schema ? context.label(schema.label.singular) : subject,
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
          const fields = visibleChangedFields(row.changedFields, subject.model, subject.excluded);
          chunk += csvLine(
            auditCsvCells(row, people, subject.label, fields, context, subject.fieldLabel),
            textual,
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
