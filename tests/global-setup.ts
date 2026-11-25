// Vitest global setup: before any test file runs, write the permission defaults of the real
// module list once (what `npm run db:sync-permissions` does). Test files then never sync while
// others run, so a sync cannot remove another file's fixture subjects mid-test. Also creates the
// schema app_test for fixture model tables, and puts the demo users' roles and active flags back as
// the seed sets them (supabase/seed-users.json), should an earlier run have died while a test had
// them stand aside (tests/exclusive/last-admin-race.test.ts changes roles, never active flags).
import postgres from "postgres";
import type { TestProject } from "vitest/node";

import { computePermissionDefaults, syncRolePermissions } from "@/core/permissions";
import { modules } from "@/modules";
import seed from "@/supabase/seed-users.json";

export default async function setup(project: TestProject): Promise<void> {
  const env = { ...project.config.env, ...process.env };
  if (env.SKIP_SUPABASE_TESTS === "1") return;
  const url = project.config.env.DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set: run `npm run env:local`");

  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    // A system job, like `npm run db:sync-permissions`: role permissions are audited (2.6b).
    await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      return syncRolePermissions(tx, computePermissionDefaults(modules));
    });
    // Only rows that differ are written (an unchanged row writes no audit entry anyway).
    const demo = seed.users.map(({ email, role }) => ({ email, role }));
    await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      await tx`
        update app.core_profiles p set role = d.role, is_active = true
        from jsonb_to_recordset(${tx.json(demo)}) as d(email text, role text)
        join auth.users u on lower(u.email) = lower(d.email)
        where p.user_id = u.id and (p.role is distinct from d.role or not p.is_active)
      `;
    });
    // Schema of the fixture model tables (tests/fixtures/records); never in a production migration.
    await sql`create schema if not exists app_test`;
    await sql`grant usage on schema app_test to authenticated`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
