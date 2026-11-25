// Role overrides through the record service (stage 2.6b, carry-over of 2.3; DIRECTRICES 2.6, 3.4,
// 3.6): one audited operation each, undoable back to the level and source the row had; the
// admin role keeps user administration (the role-override path of the last-admin rule); refused
// to everyone without `users`, and both new administration subjects refused to every key.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { setRoleOverride } from "@/core/permissions/overrides";
import { RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import { saveRecordFromForm } from "@/core/views/record-actions";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteSubjects,
  deleteTestUsers,
  fixtureDb,
  insertKey,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
const context = createViewContext("es", (key) => key);

async function rowOf(role: string, subject: string) {
  const [row] = await fixtureDb()<{ id: string; level: string; source: string }[]>`
    select id::text, level, source from app.core_role_permissions
    where role = ${role} and subject = ${subject}
  `;
  return row;
}

describe.skipIf(skipDb)("role overrides", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let readonly: TestUser;
  const subject = uniqueSubject("t_override");
  const as = (user: TestUser): Actor => ({ kind: "human", userId: user.userId });

  beforeAll(async () => {
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    readonly = await createTestUser("readonly");
    // A fixture model with the defaults the sync would write for it.
    await asSystem(async (tx) => {
      await tx`insert into app.core_permission_subjects (subject, kind) values (${subject}, 'model')`;
      await tx`
        insert into app.core_role_permissions (role, subject, kind, level, source)
        values ('readonly', ${subject}, 'model', 'none', 'default'),
          ('admin', ${subject}, 'model', 'delete', 'default')
      `;
    });
  });

  afterAll(async () => {
    await deleteSubjects([subject]);
    await deleteTestUsers([admin, manager, readonly]);
    await closeFixtureDb();
    await closeDb();
  });

  const canRead = async (user: TestUser) => {
    const [row] = await withActor(
      as(user),
      (tx) => tx<{ allowed: boolean }[]>`select app.can(${subject}, 'read') as allowed`,
    );
    return row?.allowed;
  };

  it("changes a level as one audited operation, and its undo puts back level and source", async () => {
    expect(await canRead(readonly)).toBe(false);
    const saved = await setRoleOverride(engine, as(admin), {
      role: "readonly",
      subject,
      level: "read",
    });
    expect(await rowOf("readonly", subject)).toMatchObject({ level: "read", source: "override" });
    expect(await canRead(readonly)).toBe(true);
    const audit = await fixtureDb()<
      { subject: string; changed_fields: string[]; user_id: string }[]
    >`
      select subject, changed_fields, user_id::text from app.core_audit_log
      where operation_id = ${saved.operationId}
    `;
    expect(audit).toEqual([
      {
        subject: "core.role_permission",
        changed_fields: ["level", "source"],
        user_id: admin.userId,
      },
    ]);

    const preview = await engine.changes.previewUndo(as(admin), saved.operationId as string);
    const applied = await engine.changes.apply(as(admin), preview.token as string, preview.count);
    expect(applied.status).toBe("applied");
    expect(await rowOf("readonly", subject)).toMatchObject({ level: "none", source: "default" });
    expect(await canRead(readonly)).toBe(false);
  });

  it("keeps user administration with the admin role, whoever asks and however", async () => {
    // Each right whose loss no override could give back (the migration lists why).
    for (const [target, level] of [
      ["users", "none"],
      ["core.user", "read"],
      ["core.role_permission", "read"],
      ["core.role_permission", "none"],
    ] as const) {
      await expect(
        setRoleOverride(engine, as(admin), { role: "admin", subject: target, level }),
      ).rejects.toMatchObject({
        code: "invalid",
        issues: [{ field: "values", messageKey: "users.errors.adminRoleKept" }],
      });
    }
    // Directly in the database too, a system job included.
    for (const target of ["users", "core.user", "core.role_permission"]) {
      await expect(
        asSystem(
          (tx) =>
            tx`update app.core_role_permissions set level = 'none', source = 'override' where role = 'admin' and subject = ${target}`,
        ),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "core_role_permissions_admin_kept",
      });
    }
    expect(await rowOf("admin", "users")).toMatchObject({ level: "write" });
    expect(await rowOf("admin", "core.role_permission")).toMatchObject({ level: "delete" });
    // Any other admin right can be lowered and given back through an override: no lock-out.
    const lowered = await setRoleOverride(engine, as(admin), {
      role: "admin",
      subject,
      level: "none",
    });
    await setRoleOverride(engine, as(admin), { role: "admin", subject, level: "delete" });
    expect(lowered.changed).toBe(true);
    expect(await rowOf("admin", subject)).toMatchObject({ level: "delete" });
  });

  it("refuses bad input, a capability level that does not exist, and an unknown pair", async () => {
    await expect(
      setRoleOverride(engine, as(admin), { role: "jefe", subject, level: "read" }),
    ).rejects.toBeInstanceOf(RecordError);
    await expect(
      setRoleOverride(engine, as(admin), { role: "sales", subject: "undo", level: "read" }),
    ).rejects.toMatchObject({ issues: [{ field: "level" }] });
    await expect(
      setRoleOverride(engine, as(admin), { role: "sales", subject: "zz_none", level: "read" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses every generic write path, the admin's included: only the service writes it", async () => {
    const row = (await rowOf("readonly", subject)) as { id: string };
    // A generic save could write a row back as a default with any level.
    await expect(
      engine.records.save(as(admin), "core.role_permission", {
        id: row.id,
        values: { level: "delete", source: "default" },
      }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      engine.changes.preview(as(admin), {
        subject: "core.role_permission",
        items: [{ op: "update", id: row.id, patch: { level: "read" } }],
      }),
    ).rejects.toMatchObject({ code: "unsupported" });
    const form = new FormData();
    form.set("__subject", "core.role_permission");
    form.set("__id", row.id);
    form.set("level", "delete");
    const state = await saveRecordFromForm(engine, as(admin), form, context);
    expect(state).toEqual({ status: "error", formError: "errors.records.unsupported" });
    expect(await rowOf("readonly", subject)).toMatchObject({ level: "none" });
  });

  it("is refused to everyone without `users`, through the service and the database", async () => {
    await expect(
      setRoleOverride(engine, as(manager), { role: "readonly", subject, level: "read" }),
    ).rejects.toBeInstanceOf(PermissionError);
    const updated = await withActor(
      as(manager),
      (tx) => tx`
        update app.core_role_permissions set level = 'read'
        where role = 'readonly' and subject = ${subject} returning id
      `,
    );
    expect(updated).toEqual([]);
    expect(await rowOf("readonly", subject)).toMatchObject({ level: "none" });
  });

  it("never lets a key reach module states or role permissions, whatever its map says", async () => {
    for (const kind of ["agent", "integration"] as const) {
      const keyId = await insertKey(admin, kind === "agent" ? "mcp" : "rest", {
        models: { "core.module_state": "write", "core.role_permission": "write" },
        capabilities: { modules: true, users: true },
      });
      const actor: Actor = { kind, userId: admin.userId, keyId, keyName: "prueba" };
      const [row] = await withActor(
        actor,
        (tx) => tx<{ modules: boolean; permissions: boolean; rows: number }[]>`
          select app.can('core.module_state', 'read') as modules,
            app.can('core.role_permission', 'read') as permissions,
            (select count(*)::int from app.core_role_permissions) as rows
        `,
      );
      expect(row, kind).toEqual({ modules: false, permissions: false, rows: 0 });
    }
    // And the subjects table refuses to declare them usable by keys.
    for (const name of ["core.module_state", "core.role_permission"]) {
      await expect(
        asSystem(
          (tx) =>
            tx`update app.core_permission_subjects set key_allowed = true where subject = ${name}`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });
});
