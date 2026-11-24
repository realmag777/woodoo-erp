// Vitest global setup: before any test file runs, write the permission defaults of the real
// module list once (what `npm run db:sync-permissions` does). Test files then never sync while
// others run, so a sync cannot remove another file's fixture subjects mid-test. Also creates the
// schema app_test for fixture model tables.
import postgres from "postgres";
import type { TestProject } from "vitest/node";

import { computePermissionDefaults, syncRolePermissions } from "@/core/permissions";
import { modules } from "@/modules";

export default async function setup(project: TestProject): Promise<void> {
  const env = { ...project.config.env, ...process.env };
  if (env.SKIP_SUPABASE_TESTS === "1") return;
  const url = project.config.env.DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set: run `npm run env:local`");

  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    await sql.begin((tx) => syncRolePermissions(tx, computePermissionDefaults(modules)));
    // Schema of the fixture model tables (tests/fixtures/records); never in a production migration.
    await sql`create schema if not exists app_test`;
    await sql`grant usage on schema app_test to authenticated`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
