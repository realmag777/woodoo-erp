// The module table recipe (modules/README.md; DIRECTRICES 2.3, 3.4, 11.1, carried over from 2.4),
// checked in the database for every model of every installed module, so a new module's table that
// skips a step fails here: RLS on (and forced on nobody's behalf), select / insert / update policies
// for `authenticated` that call app.can on the model's subject, no delete policy and no delete grant
// (soft delete only), registered for audit under its subject with the touch and audit triggers,
// one GIN index on `custom`, and the soft-delete guard when the model soft-deletes. An append-only
// model (`operations.update: false`, e.g. stock moves, DIRECTRICES 3.5) has no update policy and no
// update grant either, and the append-only trigger `<table>_append_only`.
import { afterAll, describe, expect, it } from "vitest";

import { canUpdate } from "@/core/models/registry";
import { modules } from "@/modules";
import { closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";

const models = modules.flatMap((manifest) => manifest.models ?? []);

describe.skipIf(skipDb)("module tables follow the recipe", () => {
  afterAll(closeFixtureDb);

  it("has models to check", () => {
    expect(models.length).toBeGreaterThan(0);
  });

  it.each(models.map((model) => [model.subject, model] as const))("%s", async (subject, model) => {
    const sql = fixtureDb();
    const [schema, name] = model.table.split(".") as [string, string];
    const [table] = await sql<{ rls: boolean; oid: number }[]>`
      select c.relrowsecurity as rls, c.oid::int as oid
      from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relname = ${name}
    `;
    expect(table?.rls, "row level security").toBe(true);

    const policies = await sql<{ cmd: string; roles: string[]; text: string }[]>`
      select cmd, roles::text[] as roles, coalesce(qual, '') || ' ' || coalesce(with_check, '') as text
      from pg_catalog.pg_policies where schemaname = ${schema} and tablename = ${name}
    `;
    const appendOnly = !canUpdate(model);
    const commands = policies.map((policy) => policy.cmd).sort();
    expect(commands, "policies").toEqual(
      appendOnly ? ["INSERT", "SELECT"] : ["INSERT", "SELECT", "UPDATE"],
    );
    for (const policy of policies) {
      expect(policy.roles).toEqual(["authenticated"]);
      expect(policy.text).toContain(`app.can('${subject}'::text`);
    }
    const [grants] = await sql<{ can_delete: boolean; can_update: boolean }[]>`
      select has_table_privilege('authenticated', ${model.table}, 'DELETE') as can_delete,
        has_table_privilege('authenticated', ${model.table}, 'UPDATE') as can_update
    `;
    expect(grants?.can_delete, "no delete grant").toBe(false);
    if (appendOnly) expect(grants?.can_update, "no update grant").toBe(false);

    const [audited] = await sql<{ subject: string }[]>`
      select subject from app.core_audited_tables where table_name = ${model.table}
    `;
    expect(audited?.subject, "audited under its subject").toBe(subject);

    const triggers = await sql<{ name: string }[]>`
      select t.tgname as name from pg_catalog.pg_trigger t
      where t.tgrelid = ${table?.oid ?? 0}::oid and not t.tgisinternal
    `;
    const triggerNames = triggers.map((trigger) => trigger.name);
    expect(triggerNames).toEqual(expect.arrayContaining([`${name}_touch_row`, `${name}_audit`]));
    if (model.softDelete) expect(triggerNames).toContain(`${name}_soft_delete_guard`);
    if (appendOnly) expect(triggerNames).toContain(`${name}_append_only`);

    const indexes = await sql<{ definition: string }[]>`
      select indexdef as definition from pg_catalog.pg_indexes
      where schemaname = ${schema} and tablename = ${name}
    `;
    const gin = indexes.filter((index) =>
      /USING gin \(custom jsonb_path_ops\)/.test(index.definition),
    );
    expect(gin, "one GIN index on custom").toHaveLength(1);
  });
});
