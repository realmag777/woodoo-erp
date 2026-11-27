// Module documents (core/modules/types.ts ModuleDocument): the one generic path from the browser
// to a module's rendered document (an order's PDF). The app's route handler refuses cross-site
// requests and guests; this checks the request's shape, that the module is installed and enabled
// (DIRECTRICES 1.7) and declares the document, then renders it as the person — who must be able
// to read the record (the document checks read permission, then RLS). A record they may not read
// and one that does not exist get the same 404 (IDOR, 14.1). The answer is an attachment that runs
// nothing: the type is fixed, nosniff, and the sandboxed file policy (security/headers.ts).
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { FILE_RESPONSE_POLICY } from "../security/headers";
import type { ViewContext } from "../views/format";

import type { ModuleManifest, RenderedDocument } from "./types";

const log = logger.child({ area: "documents" });

const requestSchema = z.strictObject({
  module: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
  id: z.uuid(),
});

const notFound = () => Response.json({ error: { code: "not_found" } }, { status: 404 });

/** A filename for Content-Disposition: plain ASCII letters, digits, dot, dash, underscore. */
export function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
  return cleaned === "" || /^\.+$/.test(cleaned) ? "document.pdf" : cleaned;
}

/** The headers of a document download. */
export function documentHeaders(document: Pick<RenderedDocument, "filename" | "contentType">) {
  return {
    "Content-Type": document.contentType,
    "Content-Disposition": `attachment; filename="${safeFilename(document.filename)}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": FILE_RESPONSE_POLICY,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "private, no-store",
  };
}

/** Renders `module`'s document `name` of record `id` for `actor` as an HTTP response. */
export async function moduleDocumentResponse(
  engine: Engine,
  manifests: readonly ModuleManifest[],
  actor: Actor,
  request: unknown,
  context: ViewContext,
): Promise<Response> {
  const parsed = requestSchema.safeParse(request);
  if (!parsed.success) return notFound();
  const { module, name, id } = parsed.data;
  const manifest = manifests.find((candidate) => candidate.id === module);
  const load =
    manifest?.documents && Object.hasOwn(manifest.documents, name)
      ? manifest.documents[name]
      : undefined;
  if (!load || !engine.modules.isEnabled(module)) return notFound();
  try {
    const { default: document } = await load();
    const rendered = await document.render({ engine, actor, context }, id);
    if (!rendered) return notFound();
    return new Response(new Uint8Array(rendered.bytes), {
      status: 200,
      headers: documentHeaders(rendered),
    });
  } catch (error) {
    // No read permission: the same answer as a record that does not exist.
    if (error instanceof PermissionError) return notFound();
    log.error("document failed", { module, name, error });
    return Response.json({ error: { code: "internal" } }, { status: 500 });
  }
}
