// Writes the default role permissions (core + module manifests) to app.core_role_permissions, and
// gives every installed module its state row (app.core_module_state, enabled when new).
// Idempotent; admin overrides (source 'override') and existing module states are kept. Part of
// `npm run db:reset`, `npm run db:seed` and, later, the deploy migration command.
// Usage: npm run db:sync-permissions
//
// A system job (DIRECTRICES 2.7, 3.4): no acting user, so it runs through withSystem and is
// listed in docs/service-role-usage.md.
import { closeDb, withSystem } from "@/core/db";
import { logger } from "@/core/logger";
import { syncModuleStates } from "@/core/modules/state-sync";
import { computePermissionDefaults, syncRolePermissions } from "@/core/permissions";
import { modules } from "@/modules";

async function main(): Promise<void> {
  const defaults = computePermissionDefaults(modules);
  const { result, moduleStates } = await withSystem("permissions-sync", async (tx) => ({
    result: await syncRolePermissions(tx, defaults),
    moduleStates: await syncModuleStates(
      tx,
      modules.map((manifest) => manifest.id),
    ),
  }));
  logger.info("role permissions synced", {
    subjects: defaults.subjects.length,
    rows: defaults.rows.length,
    moduleStatesAdded: moduleStates,
    ...result,
  });
}

try {
  await main();
} catch (error) {
  logger.error("role permissions sync failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
