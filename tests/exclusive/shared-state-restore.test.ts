// A unit-test run killed while a test had changed something for everyone (a role's capability,
// the company settings, a module turned off) must not leave the next run — or the demo — broken,
// and the repair must touch nothing a person changed since (tests/helpers/shared-state.ts, run by
// tests/global-setup.ts). Here the changes are made and noted exactly as the tests do, the "crash"
// skips their own restore, and the global setup's restore puts them back.
//
// Exclusive project: it changes the read-only role, the company settings and the crm module.
import { existsSync, readdirSync } from "node:fs";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import seed from "@/supabase/seed-users.json";
import { asSystem, closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";
import {
  JOURNAL_DIR,
  journalEntries,
  noteSharedChange,
  restoreSharedChanges,
  type RoleLevel,
} from "@/tests/helpers/shared-state";

async function level(role: string, subject: string): Promise<RoleLevel | undefined> {
  const [row] = await asSystem(
    (tx) => tx<RoleLevel[]>`
      select level, source from app.core_role_permissions where role = ${role} and subject = ${subject}
    `,
  );
  return row;
}

async function setLevel(role: string, subject: string, value: RoleLevel): Promise<void> {
  await asSystem(
    (tx) => tx`
      update app.core_role_permissions set level = ${value.level}, source = ${value.source}
      where role = ${role} and subject = ${subject}
    `,
  );
}

async function settings(): Promise<{ company_name: string; city: string | null }> {
  const [row] = await asSystem(
    (tx) => tx<{ company_name: string; city: string | null }[]>`
      select company_name, city from app.core_settings where singleton
    `,
  );
  return row as { company_name: string; city: string | null };
}

async function crmEnabled(): Promise<boolean | undefined> {
  const [row] = await asSystem(
    (tx) => tx<{ enabled: boolean }[]>`
      select enabled from app.core_module_state where module_id = 'crm'
    `,
  );
  return row?.enabled;
}

const granted: RoleLevel = { level: "write", source: "override" };
const plain: RoleLevel = { level: "none", source: "default" };

describe.skipIf(skipDb)("shared state after a crashed unit-test run", () => {
  let original: { company_name: string; city: string | null };
  let adminId: string;
  let sql: postgres.Sql;

  beforeAll(async () => {
    original = await settings();
    const email = seed.users.find((user) => user.role === "admin")?.email as string;
    const [admin] = await fixtureDb()<{ id: string }[]>`
      select id::text from auth.users where lower(email) = lower(${email})
    `;
    adminId = (admin as { id: string }).id;
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
  });

  afterAll(async () => {
    // Whatever happened above, everything goes back (and the journal is empty).
    await restoreSharedChanges(sql);
    await setLevel("readonly", "bulk", plain);
    await setLevel("readonly", "audit", plain);
    await asSystem(
      (tx) => tx`
        update app.core_settings
        set company_name = ${original.company_name}, city = ${original.city}
        where singleton
      `,
    );
    await asSystem(
      (tx) => tx`update app.core_module_state set enabled = true where module_id = 'crm'`,
    );
    await sql.end({ timeout: 5 });
    await closeFixtureDb();
    await closeDb();
  });

  it("puts back what the journal lists, where it is still what the test left", async () => {
    // A test notes, then changes; the run dies before its own restore.
    noteSharedChange({
      kind: "role",
      role: "readonly",
      subject: "bulk",
      before: plain,
      set: granted,
    });
    await setLevel("readonly", "bulk", granted);
    noteSharedChange({
      kind: "role",
      role: "readonly",
      subject: "audit",
      before: plain,
      set: granted,
    });
    await setLevel("readonly", "audit", granted);
    noteSharedChange({ kind: "settings", before: { company_name: original.company_name } });
    await asSystem(
      (tx) => tx`update app.core_settings set company_name = 'Empresa de prueba' where singleton`,
    );
    noteSharedChange({ kind: "module", module: "crm" });
    await asSystem(
      (tx) => tx`update app.core_module_state set enabled = false where module_id = 'crm'`,
    );
    // Meanwhile an admin takes the audit capability away on purpose: no longer what the test left.
    await setLevel("readonly", "audit", { level: "none", source: "override" });
    expect(readdirSync(JOURNAL_DIR).length).toBeGreaterThanOrEqual(4);

    // The next run's global setup.
    expect(await restoreSharedChanges(sql)).toBe(4);

    expect(await level("readonly", "bulk")).toEqual(plain);
    expect(await level("readonly", "audit")).toEqual({ level: "none", source: "override" });
    expect((await settings()).company_name).toBe(original.company_name);
    expect(await crmEnabled()).toBe(true);
    expect(journalEntries()).toEqual([]);
    expect(existsSync(JOURNAL_DIR)).toBe(true);
  });

  it("never writes settings back over a change a person made since", async () => {
    noteSharedChange({ kind: "settings", before: { city: original.city } });
    await asSystem(
      (tx) => tx`update app.core_settings set city = 'Ciudad de prueba' where singleton`,
    );
    // The demo admin changes the city afterwards (a real person: updated_by is theirs, stamped
    // from auth.uid() by the table's trigger).
    await fixtureDb().begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId })}, true)`;
      await tx`update app.core_settings set city = 'Valencia del admin' where singleton`;
    });
    expect(await restoreSharedChanges(sql)).toBe(1);
    expect((await settings()).city).toBe("Valencia del admin");
    // Nothing noted: nothing done.
    expect(await restoreSharedChanges(sql)).toBe(0);
  });
});
