// Cleanup of uploads nothing references any more (carried over from 2.6a; migration
// 20261202120000_core_upload_cleanup.sql). Uploads are never deleted when a row gets a new one,
// so an undo can put the old one back (DIRECTRICES 3.6); this system job removes, from every
// registered bucket (the company logo, product images…), the objects that are older than the
// undo window, that no current row references, and that no audit entry of the window references.
// Run by `npm run storage:cleanup` (scripts/storage/cleanup-uploads.mts; a scheduled job in the
// cloud, stage 10). Listed in docs/service-role-usage.md (job `uploads-cleanup`).
import "server-only";

import { withSystem } from "../db";
import { logger } from "../logger";

import { removeObjects } from "./store";

/**
 * Days an operation that changed an image stays undoable with its image: after that, an undo
 * still restores the row's reference, but the object may be gone (the image shows as missing).
 */
export const UPLOAD_UNDO_WINDOW_DAYS = 30;

/** Objects examined per run and bucket; a later run takes the rest. */
export const CLEANUP_BATCH = 1000;

export interface CleanupResult {
  /** Removed object names by bucket. */
  readonly removed: Readonly<Record<string, readonly string[]>>;
}

export interface CleanupOptions {
  readonly windowDays?: number;
  readonly limit?: number;
}

/** Removes the unreferenced uploads of every registered bucket (see the file comment). */
export async function cleanupUnreferencedUploads(
  options: CleanupOptions = {},
): Promise<CleanupResult> {
  const windowDays = Math.trunc(options.windowDays ?? UPLOAD_UNDO_WINDOW_DAYS);
  const limit = Math.trunc(options.limit ?? CLEANUP_BATCH);
  const rows = await withSystem(
    "uploads-cleanup",
    (tx) => tx<{ bucket: string; name: string }[]>`
      select bucket, name from app.unreferenced_uploads(${windowDays}::int, ${limit}::int)
    `,
  );
  const byBucket = new Map<string, string[]>();
  for (const row of rows) byBucket.set(row.bucket, [...(byBucket.get(row.bucket) ?? []), row.name]);
  const removed: Record<string, readonly string[]> = {};
  for (const [bucket, names] of byBucket) {
    await removeObjects("uploads-cleanup", bucket, names);
    removed[bucket] = names;
    // Names only: random object names, no personal data.
    logger.info("unreferenced uploads removed", { bucket, count: names.length });
  }
  return { removed };
}
