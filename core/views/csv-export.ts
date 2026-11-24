// CSV export of a list's current filter and sort (DIRECTRICES 5.4, 14.2), streamed as the rows
// are read. Refused before anything is sent when the actor may not read the model or the query
// is not valid; the file name holds no user input.
import "server-only";

import type { Actor } from "../db";
import { DataError } from "../data/errors";
import { listInputFromSearchParams } from "../data/query";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { parseModelSubject } from "../models/subject";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";

import type { ViewContext } from "./format";

const log = logger.child({ area: "csv-export" });

/** The client went away: the export stops at its next batch, nothing is logged as a failure. */
class ExportCancelled extends Error {
  constructor() {
    super("csv export cancelled");
    this.name = "ExportCancelled";
  }
}

function jsonError(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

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
  const filename = `${definition.plural ?? `${model}s`}-${new Date().toISOString().slice(0, 10)}.csv`;
  const encoder = new TextEncoder();

  // start() runs inside the constructor, so the controller is set right away.
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
    },
    // The client disconnected: the next write throws, which ends the export's transaction.
    cancel() {
      cancelled = true;
    },
  });
  let started!: () => void;
  const firstChunk = new Promise<void>((resolve) => {
    started = resolve;
  });
  const run = engine.data.exportCsv(actor, subject, listInputFromSearchParams(params), {
    context,
    write: (chunk) => {
      if (cancelled) throw new ExportCancelled();
      controller.enqueue(encoder.encode(chunk));
      started();
    },
  });

  // The service checks permission and the query before it writes the header: wait for the
  // header, so a refusal becomes a status code instead of a broken file.
  try {
    await Promise.race([firstChunk, run]);
  } catch (error) {
    return exportError(error, context, subject);
  }
  run.then(
    () => {
      // A stream the client already cancelled refuses close(); nothing is left to send.
      try {
        controller.close();
      } catch {
        // already closed or cancelled
      }
    },
    (error: unknown) => {
      if (error instanceof ExportCancelled || cancelled) return;
      log.error("csv export failed while streaming", { subject, error });
      try {
        controller.error(new Error("export failed"));
      } catch {
        // already closed or cancelled
      }
    },
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
