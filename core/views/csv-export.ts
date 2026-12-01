// CSV export of a list's current filter and sort (DIRECTRICES 5.4, 14.2), streamed as the rows
// are read (csv-stream.ts). Refused before anything is sent when the actor may not read the model
// or the query is not valid; the file name holds no user input.
import "server-only";

import type { Actor } from "../db";
import { DataError } from "../data/errors";
import { listInputFromSearchParams } from "../data/query";
import type { Engine } from "../engine";
import { csvFileName, csvFormatOf } from "../fields/csv";
import { logger } from "../logger";
import { parseModelSubject } from "../models/subject";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";

import { csvStreamResponse, jsonError } from "./csv-stream";
import type { ViewContext } from "./format";

const log = logger.child({ area: "csv-export" });

function exportError(error: unknown, context: ViewContext, subject: string): Response {
  if (error instanceof PermissionError) {
    return jsonError(403, "forbidden", context.t("errors.permissions.forbidden"));
  }
  if (error instanceof DataError) {
    return jsonError(400, "invalid_query", context.t(error.messageKey, { subject }));
  }
  if (error instanceof RecordError) {
    return jsonError(404, "not_found", context.t("errors.records.notFound"));
  }
  log.error("csv export failed", { subject, error });
  return jsonError(500, "server_error", context.t("views.errors.generic"));
}

export async function csvExportResponse(
  engine: Engine,
  actor: Actor,
  subject: string,
  params: URLSearchParams,
  context: ViewContext,
): Promise<Response> {
  const definition = engine.models.get(subject);
  if (!definition) return jsonError(404, "not_found", context.t("errors.records.notFound"));

  const { model } = parseModelSubject(subject);
  const filename = csvFileName(
    context.label(definition.label.plural),
    definition.plural ?? `${model}s`,
  );
  return csvStreamResponse(
    filename,
    (write) =>
      engine.data.exportCsv(actor, subject, listInputFromSearchParams(params), {
        context,
        format: csvFormatOf(context.locale, context.timeZone),
        write,
      }),
    (error) => exportError(error, context, subject),
    subject,
  );
}
