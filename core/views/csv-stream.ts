// A CSV file streamed as its rows are read (DIRECTRICES 5.4, 14.2): the response starts once the
// producer has written its first chunk (the header), so a refusal before that — permission, a
// bad query — becomes a status code instead of a broken file. A client that goes away stops the
// producer at its next write. Shared by the generic list export and the audit export.
import "server-only";

import { logger } from "../logger";

const log = logger.child({ area: "csv-export" });

/** The client went away: the export stops at its next batch, nothing is logged as a failure. */
class ExportCancelled extends Error {
  constructor() {
    super("csv export cancelled");
    this.name = "ExportCancelled";
  }
}

export function jsonError(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Runs `produce`, which writes the file through `write` (header first), and streams it as
 * `filename` (code-made, no user input). `refuse` turns an error thrown before the header into a
 * response; `area` names the export in the logs (no values are logged).
 */
export async function csvStreamResponse(
  filename: string,
  produce: (write: (chunk: string) => void) => Promise<unknown>,
  refuse: (error: unknown) => Response,
  area: string,
): Promise<Response> {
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
  const run = produce((chunk) => {
    if (cancelled) throw new ExportCancelled();
    controller.enqueue(encoder.encode(chunk));
    started();
  });

  try {
    await Promise.race([firstChunk, run]);
  } catch (error) {
    return refuse(error);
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
      log.error("csv export failed while streaming", { area, error });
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
