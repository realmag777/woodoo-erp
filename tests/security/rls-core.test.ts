import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, withAnonymous, type Actor, type Tx } from "@/core/db";
import { applyActor } from "@/core/db/actor";
import { createKey } from "@/core/keys";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  deleteSubjects,
  fixtureDb,
  grantSubject,
  insertKey,
  setProfile,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

// Row Level Security tested directly against the database with different users (DIRECTRICES
// 2.3, 14.1): the core tables, and a fixture model table whose policies call app.can the way
// every module table will.

const refused = { code: "42501" }; // insufficient privilege: RLS, grant or guard trigger

async function rows(actor: Actor, query: (tx: Tx) => Promise<readonly unknown[]>) {
  return withActor(actor, query);
}

describe.skipIf(skipDb)("row level security on the core tables", () => {
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let readonly: TestUser;

  beforeAll(async () => {
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    sales = await createTestUser("sales");
    readonly = await createTestUser("readonly");
  });

  afterAll(async () => {
    await deleteTestUsers([admin, manager, sales, readonly]);
    await closeFixtureDb();
    await closeDb();
  });

  describe("schema exposure", () => {
    it("keeps app out of the PostgREST schemas", () => {
      const config = readFileSync(new URL("../../supabase/config.toml", import.meta.url), "utf8");
      const schemas = config.match(/^\s*schemas\s*=\s*\[([^\]]*)\]/m)?.[1] ?? "";
      expect(schemas).not.toMatch(/["']app["']/);
    });

    it("refuses app tables over the REST API, even with a profile header", async () => {
      const url = process.env.SUPABASE_URL;
      const apikey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
      const response = await fetch(`${url}/rest/v1/core_profiles?select=*`, {
        headers: { apikey, "Accept-Profile": "app" },
      });
      expect(response.ok).toBe(false);
    });

    it("lets PUBLIC execute no function in app", async () => {
      const open = await fixtureDb()<{ proname: string }[]>`
        select p.proname from pg_proc p
        where p.pronamespace = 'app'::regnamespace
          and has_function_privilege('public', p.oid, 'execute')
      `;
      expect(open.map((row) => row.proname)).toEqual([]);
    });

    it("gives anon no table and only the pre-authentication functions", async () => {
      const tables = await fixtureDb()<{ name: string }[]>`
        select c.relname as name from pg_class c
        where c.relnamespace = 'app'::regnamespace and c.relkind = 'r'
          and (has_table_privilege('anon', c.oid, 'select')
            or has_table_privilege('anon', c.oid, 'insert')
            or has_table_privilege('anon', c.oid, 'update')
            or has_table_privilege('anon', c.oid, 'delete')
            or has_any_column_privilege('anon', c.oid, 'select'))
      `;
      expect(tables).toEqual([]);
      const functions = await fixtureDb()<{ name: string }[]>`
        select p.proname as name from pg_proc p
        where p.pronamespace = 'app'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
        order by 1
      `;
      expect(functions.map((row) => row.name)).toEqual([
        "access_key_lookup",
        // The Settings default language of a guest's first visit (DIRECTRICES 4.3).
        "default_language",
        "module_states",
        "rate_limit_hit",
        // The same limiter answered with what is left, for the REST RateLimit-* headers (8a).
        "rate_limit_take",
      ]);
    });

    it("has RLS enabled on every app table", async () => {
      const off = await fixtureDb()<{ name: string }[]>`
        select c.relname as name from pg_class c
        where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
      `;
      expect(off).toEqual([]);
    });
  });

  describe("core_profiles", () => {
    it("shows a user only their own profile (IDOR by user id)", async () => {
      const own = await rows(sales.actor, (tx) => tx`select user_id from app.core_profiles`);
      expect(own).toEqual([{ user_id: sales.userId }]);
      const other = await rows(
        sales.actor,
        (tx) => tx`select user_id from app.core_profiles where user_id = ${manager.userId}`,
      );
      expect(other).toEqual([]);
    });

    it("lets an admin with `users` read every profile", async () => {
      const all = await rows(
        admin.actor,
        (tx) =>
          tx`select user_id from app.core_profiles where user_id in ${tx([sales.userId, manager.userId])}`,
      );
      expect(all).toHaveLength(2);
    });

    // Profiles are audited (core.user, 2.4): every write needs an operation of the same actor.
    // A person without write on core.user cannot open one, so their own edit passes RLS and is
    // then stopped by the audit trigger; role and status are stopped earlier by the guard.
    it("lets a user's own name and locale through RLS, only under profile_self, never their role or status", async () => {
      await expect(
        withActor(
          sales.actor,
          (tx) => tx`update app.core_profiles set locale = 'en' where user_id = ${sales.userId}`,
        ),
      ).rejects.toMatchObject({
        ...refused,
        message: expect.stringMatching(/profile_self operation/),
      });
      await expect(
        withActor(
          sales.actor,
          (tx) => tx`update app.core_profiles set role = 'admin' where user_id = ${sales.userId}`,
        ),
      ).rejects.toMatchObject({ ...refused, message: expect.stringMatching(/write on core.user/) });
      await expect(
        withActor(
          readonly.actor,
          (tx) =>
            tx`update app.core_profiles set is_active = true, role = 'manager' where user_id = ${readonly.userId}`,
        ),
      ).rejects.toMatchObject({ ...refused, message: expect.stringMatching(/write on core.user/) });
    });

    it("silently skips another user's profile on update (IDOR)", async () => {
      const changed = await rows(
        sales.actor,
        (tx) =>
          tx`update app.core_profiles set display_name = 'Hackeado' where user_id = ${manager.userId} returning user_id`,
      );
      expect(changed).toEqual([]);
    });

    it("lets an admin change roles in an operation, and refuses profile creation to others", async () => {
      const changed = await rows(admin.actor, async (tx) => {
        await tx`select app.operation_begin('save', 'core.user')`;
        return tx`update app.core_profiles set role = 'warehouse' where user_id = ${readonly.userId} returning role`;
      });
      expect(changed).toEqual([{ role: "warehouse" }]);
      await setProfile(readonly, { role: "readonly" });
      await expect(
        withActor(manager.actor, (tx) => tx`select app.operation_begin('save', 'core.user')`),
      ).rejects.toMatchObject(refused);

      await expect(
        withActor(
          manager.actor,
          (tx) =>
            tx`insert into app.core_profiles (user_id, display_name, role) values (${manager.userId}, 'x', 'admin')`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("sets created_by and updated_by from the actor, not from the client", async () => {
      const [row] = await rows(admin.actor, async (tx) => {
        await tx`select app.operation_begin('save', 'core.user')`;
        return tx`
          update app.core_profiles set display_name = 'Vendedora', updated_by = ${sales.userId},
            created_by = ${sales.userId}
          where user_id = ${sales.userId}
          returning created_by, updated_by
        `;
      });
      expect(row).toEqual({ created_by: null, updated_by: admin.userId });
    });
  });

  describe("agents, integrations and inactive users", () => {
    const keyActor = async (user: TestUser, kind: "agent" | "integration", map: object) => {
      const keyId = await insertKey(user, kind === "agent" ? "mcp" : "rest", map);
      return { kind, userId: user.userId, keyId, keyName: "prueba" } satisfies Actor;
    };

    it("does not let a key edit its owner's profile, whatever its map", async () => {
      for (const kind of ["agent", "integration"] as const) {
        for (const map of [{}, { capabilities: { users: true } }]) {
          const actor = await keyActor(sales, kind, map);
          const changed = await rows(
            actor,
            (tx) => tx`
              update app.core_profiles set display_name = 'Bot', locale = 'en'
              where user_id = ${sales.userId} returning user_id
            `,
          );
          expect(changed, `${kind} ${JSON.stringify(map)}`).toEqual([]);
        }
      }
    });

    it("does not let an inactive person edit their own profile", async () => {
      const inactive = await createTestUser("manager", { active: false });
      try {
        const changed = await rows(
          inactive.actor,
          (tx) => tx`
            update app.core_profiles set display_name = 'Vuelvo' where user_id = ${inactive.userId}
            returning user_id
          `,
        );
        expect(changed).toEqual([]);
      } finally {
        await deleteTestUsers([inactive]);
      }
    });

    it("does not let an admin's agent change roles or write permission overrides", async () => {
      const agent = await keyActor(admin, "agent", {
        capabilities: { users: true, settings: true },
        models: {},
      });
      const changed = await rows(
        agent,
        (tx) => tx`
          update app.core_profiles set role = 'admin' where user_id = ${readonly.userId}
          returning user_id
        `,
      );
      expect(changed).toEqual([]);
      await expect(
        withActor(
          agent,
          (tx) => tx`
            insert into app.core_role_permissions (role, subject, kind, level, source)
            values ('readonly', 'users', 'capability', 'write', 'override')
          `,
        ),
      ).rejects.toMatchObject(refused);
      expect(await rows(agent, (tx) => tx`select * from app.core_role_permissions`)).toEqual([]);
    });
  });

  describe("core_role_permissions", () => {
    it("is invisible and read-only without `users`", async () => {
      expect(
        await rows(manager.actor, (tx) => tx`select * from app.core_role_permissions`),
      ).toEqual([]);
      await expect(
        withActor(
          manager.actor,
          (tx) =>
            tx`insert into app.core_role_permissions (role, subject, kind, level, source) values ('manager', 'users', 'capability', 'write', 'override')`,
        ),
      ).rejects.toMatchObject(refused);
      const updated = await rows(
        manager.actor,
        (tx) =>
          tx`update app.core_role_permissions set level = 'write', source = 'override' where role = 'manager' and subject = 'users' returning role`,
      );
      expect(updated).toEqual([]);
    });

    it("lets an admin write overrides only inside an operation, never default rows", async () => {
      const subject = uniqueSubject("t_cap");
      await grantSubject(subject, "capability", {});
      try {
        // RLS lets the admin's override through; the audit trigger wants an operation (the
        // record service: core/permissions/overrides.ts).
        await expect(
          withActor(
            admin.actor,
            (tx) =>
              tx`insert into app.core_role_permissions (role, subject, kind, level, source) values ('sales', ${subject}, 'capability', 'write', 'override')`,
          ),
        ).rejects.toMatchObject({ code: "42501", message: expect.stringMatching(/operation/) });
        await expect(
          withActor(
            admin.actor,
            (tx) =>
              tx`insert into app.core_role_permissions (role, subject, kind, level, source) values ('manager', ${subject}, 'capability', 'write', 'default')`,
          ),
        ).rejects.toMatchObject({ code: "42501", message: expect.stringMatching(/row-level/) });
        await expect(
          withActor(
            admin.actor,
            (tx) =>
              tx`update app.core_role_permissions set level = 'write' where role = 'sales' and subject = 'users'`,
          ),
        ).rejects.toMatchObject(refused);
        // Rows are never deleted by a person (no grant): the sync owns the set of rows.
        await expect(
          withActor(
            admin.actor,
            (tx) => tx`delete from app.core_role_permissions where subject = ${subject}`,
          ),
        ).rejects.toMatchObject(refused);
      } finally {
        await deleteSubjects([subject]);
      }
    });

    it("never lets an override change a subject's kind (capability → model attack)", async () => {
      const flip = (tx: Tx) => tx`
        update app.core_role_permissions set kind = 'model', level = 'delete', source = 'override'
        where role = 'admin' and subject = 'users'
      `;
      // A row keeps its role, subject and kind (app.core_role_permissions_guard).
      await expect(withActor(admin.actor, flip)).rejects.toMatchObject(refused);
      await expect(
        withActor(
          admin.actor,
          (tx) => tx`
            insert into app.core_role_permissions (role, subject, kind, level, source)
            values ('sales', 'zz_undeclared', 'model', 'delete', 'override')
          `,
        ),
      ).rejects.toMatchObject({ code: "23503" }); // no such subject

      // And with a key mapping users as a model, the agent gets nothing of it.
      const keyId = await insertKey(admin, "mcp", { models: { users: "delete" } });
      const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "prueba" };
      const [row] = await rows(agent, (tx) => tx`select app.can('users', 'write') as allowed`);
      expect(row).toEqual({ allowed: false });
      const changed = await rows(
        agent,
        (tx) => tx`
          update app.core_profiles set role = 'admin' where user_id = ${readonly.userId}
          returning user_id
        `,
      );
      expect(changed).toEqual([]);
    });
  });

  describe("core.user is people-only (DIRECTRICES 2.6)", () => {
    it("never lets an agent or integration key reach core.user, whatever its map says", async () => {
      for (const kind of ["agent", "integration"] as const) {
        const keyId = await insertKey(admin, kind === "agent" ? "mcp" : "rest", {
          models: { "core.user": "write" },
          capabilities: {},
        });
        const actor: Actor = { kind, userId: admin.userId, keyId, keyName: "prueba" };
        const [row] = await rows(
          actor,
          (tx) => tx`
            select app.can('core.user', 'read') as read, app.can('core.user', 'write') as write
          `,
        );
        expect(row, kind).toEqual({ read: false, write: false });
        expect(
          await rows(
            actor,
            (tx) => tx`select user_id from app.core_profiles where user_id = ${readonly.userId}`,
          ),
          kind,
        ).toEqual([]);
      }
      // The same admin in person keeps it.
      const [person] = await rows(
        admin.actor,
        (tx) => tx`select app.can('core.user', 'write') as write`,
      );
      expect(person).toEqual({ write: true });
    });

    it("refuses key_allowed for core.user in the subjects table", async () => {
      await expect(
        fixtureDb()`update app.core_permission_subjects set key_allowed = true where subject = 'core.user'`,
      ).rejects.toMatchObject({ code: "23514" });
      const [subject] = await fixtureDb()<{ key_allowed: boolean }[]>`
        select key_allowed from app.core_permission_subjects where subject = 'core.user'
      `;
      expect(subject).toEqual({ key_allowed: false });
    });
  });

  describe("core_access_keys", () => {
    it("never lets a user read secret hashes, not even their own", async () => {
      await createKey(sales.actor, "mcp", "propia");
      await expect(
        withActor(sales.actor, (tx) => tx`select secret_hash from app.core_access_keys`),
      ).rejects.toMatchObject(refused);
    });

    it("refuses inserting a key for another user and editing someone else's key", async () => {
      await expect(
        withActor(
          sales.actor,
          (tx) => tx`
            insert into app.core_access_keys (user_id, type, name, prefix, secret_hash)
            values (${manager.userId}, 'mcp', 'ajena', 'AbCdEf12', ${Buffer.alloc(32)})
          `,
        ),
      ).rejects.toMatchObject(refused);

      const created = await createKey(manager.actor, "rest", "del gestor", {});
      const touched = await rows(
        sales.actor,
        (tx) =>
          tx`update app.core_access_keys set name = 'mía' where id = ${created.key.id} returning id`,
      );
      expect(touched).toEqual([]);

      // An admin may revoke it but not widen it.
      await expect(
        withActor(
          admin.actor,
          (tx) =>
            tx`update app.core_access_keys set permissions = '{"models":{"x":"delete"}}' where id = ${created.key.id}`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("keeps an expired key expired: only a new key helps", async () => {
      const created = await createKey(
        manager.actor,
        "rest",
        "caduca",
        {},
        {
          expiresAt: new Date(Date.now() + 60_000),
        },
      );
      await fixtureDb()`
        update app.core_access_keys set expires_at = now() - interval '1 second'
        where id = ${created.key.id}
      `;
      for (const expiresAt of [new Date(Date.now() + 86_400_000), null]) {
        await expect(
          withActor(
            manager.actor,
            (tx) => tx`
              update app.core_access_keys set expires_at = ${expiresAt} where id = ${created.key.id}
            `,
          ),
        ).rejects.toMatchObject(refused);
      }
      // A key that has not expired yet may still get another expiry.
      const later = await createKey(
        manager.actor,
        "rest",
        "más tarde",
        {},
        {
          expiresAt: new Date(Date.now() + 60_000),
        },
      );
      const moved = await rows(
        manager.actor,
        (tx) => tx`
          update app.core_access_keys set expires_at = now() + interval '1 day'
          where id = ${later.key.id} returning id
        `,
      );
      expect(moved).toHaveLength(1);
    });

    it("records who changed a key last", async () => {
      const created = await createKey(manager.actor, "mcp", "auditada");
      const [row] = await rows(
        admin.actor,
        (tx) => tx`
          update app.core_access_keys set revoked_at = now() where id = ${created.key.id}
          returning created_by, updated_by, updated_at >= created_at as later
        `,
      );
      expect(row).toEqual({ created_by: manager.userId, updated_by: admin.userId, later: true });
    });

    it("keeps a revoked key revoked and its identity fixed", async () => {
      const created = await createKey(manager.actor, "mcp", "fija");
      await withActor(
        manager.actor,
        (tx) => tx`update app.core_access_keys set revoked_at = now() where id = ${created.key.id}`,
      );
      await expect(
        withActor(
          manager.actor,
          (tx) =>
            tx`update app.core_access_keys set revoked_at = null where id = ${created.key.id}`,
        ),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(
          manager.actor,
          (tx) =>
            tx`update app.core_access_keys set user_id = ${sales.userId} where id = ${created.key.id}`,
        ),
      ).rejects.toMatchObject(refused); // no update grant on user_id
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`delete from app.core_access_keys where id = ${created.key.id}`,
        ),
      ).rejects.toMatchObject(refused);
    });
  });

  describe("core_module_state and core_rate_limits", () => {
    it("refuses module changes without `modules`", async () => {
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`insert into app.core_module_state (module_id, enabled) values ('zz_x', false)`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("gives no direct access to rate limit counters, signed in or not", async () => {
      await expect(
        withActor(admin.actor, (tx) => tx`select * from app.core_rate_limits`),
      ).rejects.toMatchObject(refused);
      await expect(
        withAnonymous((tx) => tx`delete from app.core_rate_limits`),
      ).rejects.toMatchObject(refused);
    });
  });
});

describe.skipIf(skipDb)("row level security through app.can on a model table", () => {
  // A model table with the policies every module table gets (read / write / delete by
  // app.can('<model>', level)), created inside one fixture transaction that is rolled back.
  // DDL takes no bind parameters, so the model name is a constant; the rollback keeps it private.
  let users: Record<"manager" | "sales" | "warehouse", TestUser>;

  class Rollback extends Error {}

  beforeAll(async () => {
    users = {
      manager: await createTestUser("manager"),
      sales: await createTestUser("sales"),
      warehouse: await createTestUser("warehouse"),
    };
  });

  afterAll(async () => {
    await deleteTestUsers(Object.values(users));
    await closeFixtureDb();
  });

  it("enforces each role's level and leaves nothing behind", async () => {
    type Result = { ok: true; value: unknown } | { ok: false; code: string | undefined };
    const outcome: Record<string, Result> = {};

    await fixtureDb()
      .begin(async (tx) => {
        // Fixture grants (audited table): written as a system job, then each person acts.
        await tx`select set_config('app.actor_type', 'system', true)`;
        await tx`
          insert into app.core_permission_subjects (subject, kind) values ('zz_rls_fixture', 'model')
        `;
        await tx`
          insert into app.core_role_permissions (role, subject, kind, level, source) values
            ('manager', 'zz_rls_fixture', 'model', 'delete', 'override'),
            ('sales', 'zz_rls_fixture', 'model', 'read', 'override'),
            ('warehouse', 'zz_rls_fixture', 'model', 'none', 'override')
        `;
        await tx`create table app.zz_rls_fixture (id int primary key, note text)`;
        await tx`alter table app.zz_rls_fixture enable row level security`;
        await tx`grant select, insert, update, delete on app.zz_rls_fixture to authenticated`;
        await tx`
          create policy r on app.zz_rls_fixture for select to authenticated
            using ((select app.can('zz_rls_fixture', 'read')))
        `;
        await tx`
          create policy w on app.zz_rls_fixture for insert to authenticated
            with check ((select app.can('zz_rls_fixture', 'write')))
        `;
        await tx`
          create policy u on app.zz_rls_fixture for update to authenticated
            using ((select app.can('zz_rls_fixture', 'write')))
        `;
        await tx`
          create policy d on app.zz_rls_fixture for delete to authenticated
            using ((select app.can('zz_rls_fixture', 'delete')))
        `;
        await tx`insert into app.zz_rls_fixture values (1, 'uno')`;

        // Each attempt runs as the user in a savepoint, which also undoes SET LOCAL ROLE.
        const as = async (name: string, user: TestUser, query: () => Promise<unknown>) => {
          await tx`savepoint attempt`;
          await applyActor(tx, user.actor);
          try {
            outcome[name] = { ok: true, value: await query() };
          } catch (error) {
            outcome[name] = { ok: false, code: (error as { code?: string }).code };
          } finally {
            await tx`rollback to savepoint attempt`;
          }
        };

        await as("warehouseRead", users.warehouse, () => tx`select id from app.zz_rls_fixture`);
        await as("salesRead", users.sales, () => tx`select id from app.zz_rls_fixture`);
        await as(
          "salesInsert",
          users.sales,
          () => tx`insert into app.zz_rls_fixture values (2, 'dos')`,
        );
        await as(
          "salesDelete",
          users.sales,
          () => tx`delete from app.zz_rls_fixture where id = 1 returning id`,
        );
        await as(
          "managerUpdate",
          users.manager,
          () => tx`update app.zz_rls_fixture set note = 'x' where id = 1 returning id`,
        );
        await as(
          "managerDelete",
          users.manager,
          () => tx`delete from app.zz_rls_fixture where id = 1 returning id`,
        );
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });

    expect(outcome.warehouseRead).toEqual({ ok: true, value: [] });
    expect(outcome.salesRead).toMatchObject({ ok: true, value: [{ id: 1 }] });
    expect(outcome.salesInsert).toEqual({ ok: false, code: "42501" });
    expect(outcome.salesDelete).toMatchObject({ ok: true, value: [] });
    expect(outcome.managerUpdate).toMatchObject({ ok: true, value: [{ id: 1 }] });
    expect(outcome.managerDelete).toMatchObject({ ok: true, value: [{ id: 1 }] });

    const [left] = await fixtureDb()`
      select to_regclass('app.zz_rls_fixture') as fixture_table,
        (select count(*)::int from app.core_role_permissions where subject = 'zz_rls_fixture') as grants,
        (select count(*)::int from app.core_permission_subjects where subject = 'zz_rls_fixture') as declared
    `;
    expect(left).toEqual({ fixture_table: null, grants: 0, declared: 0 });
  });
});
