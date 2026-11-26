// Removes the uploads no row references any more (core/storage/cleanup.ts): objects of every
// registered bucket older than the undo window, referenced by no current row and by no audit
// entry of the window. Run it by hand or from a scheduler (stage 10).
// Usage: npm run storage:cleanup
//
// A system job (DIRECTRICES 2.7, 3.4): no acting user, so core/storage/cleanup.ts runs it as the
// job "uploads-cleanup", listed in docs/service-role-usage.md.
import { closeDb } from "@/core/db";
import { logger } from "@/core/logger";
import { cleanupUnreferencedUploads } from "@/core/storage/cleanup";

try {
  const { removed } = await cleanupUnreferencedUploads();
  const count = Object.values(removed).reduce((sum, names) => sum + names.length, 0);
  logger.info("upload cleanup finished", { count });
} catch (error) {
  logger.error("upload cleanup failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
