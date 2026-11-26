// Vitest global setup: before any test file runs, write the permission defaults of the real
// module list once (what `npm run db:sync-permissions` does). Test files then never sync while
// others run, so a sync cannot remove another file's fixture subjects mid-test. Also creates the
// schema app_test for fixture model tables, and puts the demo users' roles and active flags back as
// the seed sets them (supabase/seed-users.json), should an earlier run have died while a test had
// them stand aside (tests/exclusive/last-admin-race.test.ts changes roles, never active flags) —
// the admin row first, so the last-admin guard never stops the run. Finally it removes the users
// of unit-test runs that died before their cleanup (test-<uuid>@woodoo.test, created over an hour
// ago): never a demo user, never a user of a run still going (helpers/stale-users.ts). First of
// all it puts back what a crashed run left changed for everyone, as the journals list it: unit
// tests' (helpers/shared-state.ts) and the e2e specs' (e2e/helpers/crm.ts, also written by
// tests/exclusive/e2e-shared-state.test.ts). Before any of it, the
// database must be the local stack (scripts/db/local-target.mts): a wrong DATABASE_URL is refused
// before anything connects, so no restore, sync or clean-up ever reaches a real database.
import postgres from "postgres";
import type { TestProject } from "vitest/node";

import { computePermissionDefaults, syncRolePermissions } from "@/core/permissions";
import { applySharedRestore, forgetSharedChanges, readJournal } from "@/e2e/helpers/crm";
import { modules } from "@/modules";
import { assertLocalDatabase } from "@/scripts/db/local-target.mts";

import { restoreSharedChanges } from "./helpers/shared-state";

import { demoRestoreGroups, staleAfter, unitTestEmailPattern } from "./helpers/stale-users";

async function restoreDemoUsers(sql: postgres.Sql): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    // One statement per group (admins first): rows inside one statement have no set order.
    for (const group of demoRestoreGroups()) {
      // Only rows that differ are written (an unchanged row writes no audit entry anyway).
      await tx`
        update app.core_profiles p set role = d.role, is_active = true
        from jsonb_to_recordset(${tx.json(group)}) as d(email text, role text)
        join auth.users u on lower(u.email) = lower(d.email)
        where p.user_id = u.id and (p.role is distinct from d.role or not p.is_active)
      `;
    }
  });
}

async function removeStaleTestUsers(sql: postgres.Sql): Promise<void> {
  await sql.begin(async (tx) => {
    // The profile goes with the user (foreign key) and is audited: a system job.
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      delete from auth.users
      where email ~ ${unitTestEmailPattern}
        and created_at < now() - ${staleAfter}::interval
    `;
  });
}

export default async function setup(project: TestProject): Promise<void> {
  const env = { ...project.config.env, ...process.env };
  if (env.SKIP_SUPABASE_TESTS === "1") return;
  // The local stack only, checked before anything connects (see the file comment).
  const url = assertLocalDatabase(project.config.env.DATABASE_URL ?? process.env.DATABASE_URL);

  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    // Before the sync: a restored override goes back to a default row, which the sync then checks.
    await restoreSharedChanges(sql);
    await applySharedRestore(sql, readJournal());
    forgetSharedChanges();
    // A system job, like `npm run db:sync-permissions`: role permissions are audited (2.6b).
    await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      return syncRolePermissions(tx, computePermissionDefaults(modules));
    });
    await restoreDemoUsers(sql);
    await removeStaleTestUsers(sql);
    // Schema of the fixture model tables (tests/fixtures/records); never in a production migration.
    await sql`create schema if not exists app_test`;
    await sql`grant usage on schema app_test to authenticated`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
