// The company logo (DIRECTRICES 14.5): uploaded on the server only, checked by content (PNG,
// JPEG, WebP; at most 512 KB; no SVG, no polyglots), stored under a random name in the private
// bucket `company`, and linked to the settings row through the record service (one operation,
// undoable: an undo puts the previous logo back, so stored logos are never deleted on change).
// Served only through /api/settings/logo to signed-in people, with the type sniffed again.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { FILE_RESPONSE_POLICY } from "../security/headers";
import { checkImage, randomObjectName, sniffImage, imageKinds } from "../storage/images";
import type { ImageMime, ImageRefusal } from "../storage/images";
import { readObject, removeObject, storeObject } from "../storage/store";

import { SETTINGS_SUBJECT } from "./model";
import { readSettings, requireSettingsWrite } from "./service";

export const LOGO_BUCKET = "company";
export const LOGO_FOLDER = "logos";
export const LOGO_MAX_BYTES = 512 * 1024;

export type LogoUpload =
  | { readonly status: "saved"; readonly operationId: string | null }
  | { readonly status: "refused"; readonly reason: ImageRefusal };

/** What a browser may send as the file: a File (Blob) from FormData. */
function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

/**
 * Stores a new logo and makes it the company's. Refuses without the `settings` capability
 * (PermissionError) before reading the file; refuses files that are not a small raster image.
 */
export async function uploadLogo(engine: Engine, actor: Actor, file: unknown): Promise<LogoUpload> {
  await requireSettingsWrite(actor);
  if (!isBlob(file) || file.size === 0) return { status: "refused", reason: "empty" };
  // The declared size first: an oversized upload is refused without reading it.
  if (file.size > LOGO_MAX_BYTES) return { status: "refused", reason: "too_large" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = checkImage(bytes, LOGO_MAX_BYTES);
  if (!image.ok) return { status: "refused", reason: image.reason };

  const { id } = await readSettings(actor);
  const path = randomObjectName(LOGO_FOLDER, image.ext);
  await storeObject("company-logo-store", LOGO_BUCKET, path, bytes, image.mime);
  try {
    const result = await engine.records.save(actor, SETTINGS_SUBJECT, {
      id,
      values: { logo_path: path },
    });
    return { status: "saved", operationId: result.operationId };
  } catch (error) {
    // Nothing points at the new object: remove it, keep the original error.
    await removeObject("company-logo-store", LOGO_BUCKET, path).catch((cleanup: unknown) =>
      logger.warn("unused logo not removed", { error: cleanup }),
    );
    throw error;
  }
}

export interface LogoFile {
  readonly bytes: Uint8Array;
  readonly mime: ImageMime;
  readonly ext: string;
}

/** The current logo for a signed-in actor, or null when there is none. */
export async function readLogo(actor: Actor): Promise<LogoFile | null> {
  const { logoPath } = await readSettings(actor);
  if (!logoPath) return null;
  const bytes = await readObject("company-logo-read", LOGO_BUCKET, logoPath);
  if (!bytes) return null;
  // The stored type is not trusted either: the bytes say what they are.
  const kind = sniffImage(bytes);
  if (!kind) return null;
  return { bytes, ...imageKinds[kind] };
}

/** Headers of a served logo: the sniffed type, never sniffed again by the browser, no scripts. */
export function logoHeaders(logo: Pick<LogoFile, "mime" | "ext">): Record<string, string> {
  return {
    "Content-Type": logo.mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": FILE_RESPONSE_POLICY,
    "Content-Disposition": `inline; filename="logo.${logo.ext}"`,
    "Cross-Origin-Resource-Policy": "same-origin",
    // Per person (it sits behind the session); short, so a new logo shows up soon.
    "Cache-Control": "private, max-age=60",
  };
}

/**
 * The response of GET /api/settings/logo: 401 without a signed-in person, 403 for a request a
 * browser marks as cross-site, 404 without a logo, else the image with safe headers.
 */
export async function logoResponse(request: Request, actor: Actor | null): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return Response.json({ error: { code: "forbidden" } }, { status: 403 });
  }
  if (!actor) return Response.json({ error: { code: "unauthenticated" } }, { status: 401 });
  const logo = await readLogo(actor);
  if (!logo) return Response.json({ error: { code: "not_found" } }, { status: 404 });
  return new Response(new Uint8Array(logo.bytes), { status: 200, headers: logoHeaders(logo) });
}
