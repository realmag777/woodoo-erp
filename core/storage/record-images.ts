// Images of records (DIRECTRICES 14.5): a model declares an image data column with `imageColumn`
// (core/storage/image-column.ts)
// (e.g. a product's picture); uploads are checked by content (PNG, JPEG, WebP; no SVG, no
// polyglots; the column's size limit), stored under a random name in the column's private
// bucket, and linked to the record through the record service — one operation, undoable: an undo
// puts the previous image back, so objects are never deleted on change (the cleanup job removes
// those no row has referenced for longer than the undo window, core/storage/cleanup.ts). Served
// only through /api/images/<subject>/<id>/<column> to people who may read the record (RLS), with
// the type sniffed again.
import "server-only";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import type { ImageColumnSpec } from "../models/types";
import { requirePermission } from "../permissions/can";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { FILE_RESPONSE_POLICY } from "../security/headers";

import { objectNamePattern } from "./image-column";
import { checkImage, imageKinds, randomObjectName, sniffImage } from "./images";
import type { ImageMime, ImageRefusal } from "./images";
import { readObject, removeObject, storeObject } from "./store";

export interface RecordImageTarget {
  readonly subject: string;
  readonly id: string;
  readonly column: string;
}

export type RecordImageUpload =
  | { readonly status: "saved"; readonly operationId: string | null }
  | { readonly status: "refused"; readonly reason: ImageRefusal; readonly maxBytes: number };

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

/** The image column of a model, or RecordError `unsupported`. */
export function imageSpec(engine: Engine, subject: string, column: string): ImageColumnSpec {
  const definition = engine.models.get(subject);
  const spec = definition?.dataColumns?.[column]?.image;
  if (!spec || !engine.isAvailable(subject)) throw new RecordError("unsupported", { subject });
  return spec;
}

/** Write on the record's model and an editable model: the same as saving its form. */
async function requireImageWrite(engine: Engine, actor: Actor, subject: string): Promise<void> {
  const schema = await engine.resolver.getModelSchema(subject, actor);
  if (!schema.access.update) throw new PermissionError("forbidden", { subject, level: "write" });
}

/**
 * Stores a new image and makes it the record's. Refuses without write (PermissionError) before
 * reading the file; refuses files that are not a small raster image. `expectedVersion`: the
 * record service's stale-write check.
 */
export async function uploadRecordImage(
  engine: Engine,
  actor: Actor,
  target: RecordImageTarget,
  file: unknown,
  expectedVersion?: string,
): Promise<RecordImageUpload> {
  const spec = imageSpec(engine, target.subject, target.column);
  await requireImageWrite(engine, actor, target.subject);
  const refused = (reason: ImageRefusal): RecordImageUpload => ({
    status: "refused",
    reason,
    maxBytes: spec.maxBytes,
  });
  if (!isBlob(file) || file.size === 0) return refused("empty");
  // The declared size first: an oversized upload is refused without reading it.
  if (file.size > spec.maxBytes) return refused("too_large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = checkImage(bytes, spec.maxBytes);
  if (!image.ok) return refused(image.reason);

  const path = randomObjectName(spec.folder, image.ext);
  await storeObject("record-image-store", spec.bucket, path, bytes, image.mime);
  try {
    const result = await engine.records.save(actor, target.subject, {
      id: target.id,
      values: { [target.column]: path },
      ...(expectedVersion ? { expectedVersion } : {}),
    });
    return { status: "saved", operationId: result.operationId };
  } catch (error) {
    // Nothing points at the new object: remove it, keep the original error.
    await removeObject("record-image-store", spec.bucket, path).catch((cleanup: unknown) =>
      logger.warn("unused record image not removed", { error: cleanup }),
    );
    throw error;
  }
}

export interface RecordImageFile {
  readonly bytes: Uint8Array;
  readonly mime: ImageMime;
  readonly ext: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The current image of a record for an actor who may read it, or null (no image, no such record,
 * or not visible: RLS decides, so an id in the URL tells nothing — IDOR, 14.1).
 */
export async function readRecordImage(
  engine: Engine,
  actor: Actor,
  target: RecordImageTarget,
): Promise<RecordImageFile | null> {
  const spec = imageSpec(engine, target.subject, target.column);
  await requirePermission(actor, target.subject, "read");
  if (!uuidPattern.test(target.id)) return null;
  const adapter = engine.adapters.get(target.subject);
  if (!adapter) return null;
  const [record] = await withActor(actor, (tx) => adapter.read(tx, [target.id]));
  const path = record && !record.deleted ? record.values[target.column] : null;
  if (typeof path !== "string" || !objectNamePattern(spec.folder).test(path)) return null;
  const bytes = await readObject("record-image-read", spec.bucket, path);
  if (!bytes) return null;
  // The stored type is not trusted either: the bytes say what they are.
  const kind = sniffImage(bytes);
  if (!kind) return null;
  return { bytes, ...imageKinds[kind] };
}

/** Headers of a served image: the sniffed type, never sniffed again by the browser, no scripts. */
export function imageHeaders(image: Pick<RecordImageFile, "mime" | "ext">): Record<string, string> {
  return {
    "Content-Type": image.mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": FILE_RESPONSE_POLICY,
    "Content-Disposition": `inline; filename="image.${image.ext}"`,
    "Cross-Origin-Resource-Policy": "same-origin",
    // Per person (behind the session). The URL names the object, so a new image is a new URL.
    "Cache-Control": "private, max-age=300",
  };
}

const json = (code: string, status: number) => Response.json({ error: { code } }, { status });

/**
 * The response of GET /api/images/<subject>/<id>/<column>: 401 without a signed-in person, 403
 * for a request a browser marks as cross-site or without read, 404 when there is no image (or no
 * such image column).
 */
export async function recordImageResponse(
  engine: Engine,
  request: Request,
  actor: Actor | null,
  target: RecordImageTarget,
): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return json("forbidden", 403);
  if (!actor) return json("unauthenticated", 401);
  try {
    const image = await readRecordImage(engine, actor, target);
    if (!image) return json("not_found", 404);
    return new Response(new Uint8Array(image.bytes), { status: 200, headers: imageHeaders(image) });
  } catch (error) {
    if (error instanceof PermissionError) return json("forbidden", 403);
    if (error instanceof RecordError) return json("not_found", 404);
    throw error;
  }
}
