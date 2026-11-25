import { afterAll, describe, expect, it } from "vitest";

import type { Tx } from "@/core/db";
import { syncRolePermissions, type SyncResult } from "@/core/permissions";
import { closeFixtureDb, fixtureDb, moduleDefaults, skipDb } from "@/tests/helpers/db";

// `npm run db:sync-permissions` (DIRECTRICES 2.6): idempotent, keeps admin overrides, removes
// defaults that are no longer declared. Runs in a transaction that is rolled back.
class Rollback extends Error {}

async function inRolledBackTransaction(fn: (tx: Tx) => Promise<void>): Promise<void> {
  await fixtureDb()
    .begin(async (tx) => {
      // The sync is a system job; role permissions are audited (2.6b).
      await tx`select set_config('app.actor_type', 'system', true)`;
      await fn(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

const levelOf = async (tx: Tx, role: string, subject: string) => {
  const [row] = await tx<{ level: string; source: string }[]>`
    select level, source from app.core_role_permissions where role = ${role} and subject = ${subject}
  `;
  return row;
};

describe.skipIf(skipDb)("role permission sync", () => {
  afterAll(closeFixtureDb);

  it("keeps overrides, removes stale defaults and subjects, and is idempotent", async () => {
    const defaults = moduleDefaults();
    const results: SyncResult[] = [];

    await inRolledBackTransaction(async (tx) => {
      results.push(await syncRolePermissions(tx, defaults));
      await tx`
        update app.core_role_permissions set level = 'write', source = 'override'
        where role = 'sales' and subject = 'bulk'
      `;
      await tx`
        insert into app.core_permission_subjects (subject, kind)
        values ('zz_gone', 'model'), ('zz_dropped', 'model')
      `;
      await tx`
        insert into app.core_role_permissions (role, subject, kind, level, source)
        values ('sales', 'zz_gone', 'model', 'read', 'default'),
               ('sales', 'zz_dropped', 'model', 'read', 'override')
      `;
      await tx`
        update app.core_role_permissions set level = 'write'
        where role = 'readonly' and subject = 'undo'
      `;
      await tx`update app.core_permission_subjects set key_allowed = false where subject = 'bulk'`;

      results.push(await syncRolePermissions(tx, defaults));
      results.push(await syncRolePermissions(tx, defaults));

      // An override of a declared subject stays; one of an undeclared subject goes with it.
      expect(await levelOf(tx, "sales", "bulk")).toEqual({ level: "write", source: "override" });
      expect(await levelOf(tx, "sales", "zz_dropped")).toBeUndefined();
      expect(await levelOf(tx, "sales", "zz_gone")).toBeUndefined();
      expect(await levelOf(tx, "readonly", "undo")).toEqual({ level: "none", source: "default" });

      // Other test files' fixture subjects (t_…, zz_…) may come and go meanwhile.
      const subjects = await tx<{ subject: string; kind: string; key_allowed: boolean }[]>`
        select subject, kind, key_allowed from app.core_permission_subjects
        where subject !~ '^(t|zz)_' order by subject collate "C"
      `;
      expect(subjects).toEqual(
        defaults.subjects.map((subject) => ({
          subject: subject.subject,
          kind: subject.kind,
          key_allowed: subject.keyAllowed,
        })),
      );
      const [gone] = await tx<{ n: number }[]>`
        select count(*)::int as n from app.core_permission_subjects
        where subject in ('zz_gone', 'zz_dropped')
      `;
      expect(gone?.n).toBe(0);
      const [count] = await tx<{ n: number }[]>`
        select count(*)::int as n from app.core_role_permissions where source = 'default'
      `;
      expect(count?.n).toBe(defaults.rows.length - 1); // sales/bulk is an override now
    });

    expect(results[1]).toMatchObject({ inserted: 0, updated: 1, removed: 1 });
    expect(results[1]?.subjectsChanged).toBeGreaterThanOrEqual(3); // bulk, zz_gone, zz_dropped
    expect(results[2]).toMatchObject({ inserted: 0, updated: 0, removed: 0 });
  });
});
