// The self-edit of one's own profile (stage 2.6a, carry-over of 2.4; DIRECTRICES 1.9, 2.6, 3.4,
// 3.6): every role changes its own display name and language through the record service — one
// operation of kind profile_self, audited as the person, undoable by them — and nothing else:
// not another row, not another column, not through a key, not another table under that
// operation. Plus the hardening of app.audit_row: a user session cannot claim actor `system`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor, type Actor, type Tx } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { beginOperation, RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import {
  applyUndoForView,
  previewUndoForView,
  saveOwnRecordFromForm,
} from "@/core/views/record-actions";
import es from "@/messages/es.json";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteSubjects,
  deleteTestUsers,
  grantSubject,
  insertKey,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

const translate = (key: string) => {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  return typeof found === "string" ? found : key;
};
const context = createViewContext("es", translate);

class Rollback extends Error {}
async function attempt(actor: Actor, fn: (tx: Tx) => Promise<unknown>) {
  try {
    await withActor(actor, async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
    return null;
  } catch (error) {
    return error instanceof Rollback ? null : (error as { code?: string; message?: string });
  }
}

async function profileOf(user: TestUser) {
  const [row] = await asSystem(
    (tx) => tx`
      select display_name, locale, role, custom from app.core_profiles where user_id = ${user.userId}
    `,
  );
  return row as { display_name: string; locale: string; role: string; custom: object };
}

describe.skipIf(skipDb)("self-edit of one's own profile", () => {
  let engine: Engine;
  let admin: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    admin = await createTestUser("admin");
    sales = await createTestUser("sales");
    readonly = await createTestUser("readonly");
    other = await createTestUser("readonly");
  });

  afterAll(async () => {
    await deleteTestUsers([admin, sales, readonly, other]);
    await closeFixtureDb();
    await closeDb();
  });

  it("lets a person without write on core.user change their own name and language", async () => {
    const result = await engine.records.saveOwn(readonly.actor, "core.user", {
      display_name: "Lectora Propia",
      locale: "en",
    });
    expect(result.changed).toBe(true);
    expect(await profileOf(readonly)).toMatchObject({
      display_name: "Lectora Propia",
      locale: "en",
    });

    const [operation] = await asSystem(
      (tx) => tx`
        select kind, subject, actor_type, user_id, record_count from app.core_operations
        where id = ${result.operationId}
      `,
    );
    expect(operation).toEqual({
      kind: "profile_self",
      subject: "core.user",
      actor_type: "human",
      user_id: readonly.userId,
      record_count: 1,
    });
    const entries = await asSystem(
      (tx) => tx`
        select actor_type, user_id, record_id, changed_fields from app.core_audit_log
        where operation_id = ${result.operationId}
      `,
    );
    expect(entries).toEqual([
      {
        actor_type: "human",
        user_id: readonly.userId,
        record_id: readonly.userId,
        changed_fields: ["display_name", "locale"],
      },
    ]);
    // Nothing to change: no operation.
    const same = await engine.records.saveOwn(readonly.actor, "core.user", { locale: "en" });
    expect(same).toMatchObject({ changed: false, operationId: null });
  });

  it("lets that person undo it, without the undo capability", async () => {
    const result = await engine.records.saveOwn(readonly.actor, "core.user", { locale: "es" });
    const preview = await previewUndoForView(engine, readonly.actor, result.operationId, context);
    expect(preview.status).toBe("ready");
    expect(preview.items?.[0]?.changes).toEqual([
      { field: es.models.core_user.fields.locale, current: "español", restored: "English" },
    ]);
    const applied = await applyUndoForView(
      engine,
      readonly.actor,
      { token: preview.token, count: preview.count },
      context,
    );
    expect(applied.status).toBe("applied");
    expect((await profileOf(readonly)).locale).toBe("en");
    // Someone else (no undo capability, no write on core.user) cannot undo it.
    const second = await engine.records.saveOwn(readonly.actor, "core.user", { locale: "es" });
    const foreign = await previewUndoForView(engine, other.actor, second.operationId, context);
    expect(foreign.status).toBe("refused");
    // The admin can, as for any change.
    const byAdmin = await previewUndoForView(engine, admin.actor, second.operationId, context);
    expect(byAdmin.status).toBe("ready");
  });

  it("refuses other fields, keys, and models without a self-edit", async () => {
    await expect(
      engine.records.saveOwn(sales.actor, "core.user", { role: "admin" }),
    ).rejects.toMatchObject({ code: "invalid", issues: [{ field: "role" }] });
    await expect(
      engine.records.saveOwn(sales.actor, "core.user", { display_name: "" }),
    ).rejects.toBeInstanceOf(RecordError);
    const keyId = await insertKey(sales, "mcp", {});
    const agent: Actor = { kind: "agent", userId: sales.userId, keyId, keyName: "prueba" };
    await expect(
      engine.records.saveOwn(agent, "core.user", { locale: "en" }),
    ).rejects.toBeInstanceOf(PermissionError);
    await expect(
      engine.records.saveOwn(admin.actor, "core.settings", { company_name: "X" }),
    ).rejects.toBeInstanceOf(PermissionError);
    expect((await profileOf(sales)).role).toBe("sales");
  });

  it("saves the profile form, localized errors included", async () => {
    const form = new FormData();
    form.set("__subject", "core.user");
    form.set("display_name", "Ventas Propia");
    form.set("locale", "xx");
    const wrong = await saveOwnRecordFromForm(engine, sales.actor, form, context);
    expect(wrong).toMatchObject({
      status: "error",
      fieldErrors: { locale: [es.validation.invalidChoice] },
    });
    form.set("locale", "en");
    // A role sneaked into the form is ignored: only display name and language are read.
    form.set("role", "admin");
    const saved = await saveOwnRecordFromForm(engine, sales.actor, form, context);
    expect(saved.status).toBe("saved");
    expect(await profileOf(sales)).toMatchObject({
      display_name: "Ventas Propia",
      locale: "en",
      role: "sales",
    });
    const unknown = new FormData();
    unknown.set("__subject", "core.settings");
    expect((await saveOwnRecordFromForm(engine, sales.actor, unknown, context)).status).toBe(
      "error",
    );
  });

  describe("in the database", () => {
    it("keeps a profile_self operation to the person's own name and language", async () => {
      // Another column of their own row.
      const role = await attempt(sales.actor, async (tx) => {
        await beginOperation(tx, {
          kind: "profile_self",
          subject: "core.user",
          summary: { key: "x" },
        });
        await tx`update app.core_profiles set role = 'admin' where user_id = ${sales.userId}`;
      });
      expect(role?.code).toBe("42501");
      const custom = await attempt(sales.actor, async (tx) => {
        await beginOperation(tx, {
          kind: "profile_self",
          subject: "core.user",
          summary: { key: "x" },
        });
        await tx`update app.core_profiles set custom = '{"nota": 1}' where user_id = ${sales.userId}`;
      });
      expect(custom?.code).toBe("42501");
      // Another person's row: not even visible to update.
      let updated = -1;
      await attempt(sales.actor, async (tx) => {
        await beginOperation(tx, {
          kind: "profile_self",
          subject: "core.user",
          summary: { key: "x" },
        });
        updated = (
          await tx`update app.core_profiles set display_name = 'X' where user_id = ${other.userId} returning 1`
        ).length;
      });
      expect(updated).toBe(0);
      // The kind belongs to core.user only, and to people only.
      const subject = await attempt(admin.actor, (tx) =>
        beginOperation(tx, {
          kind: "profile_self",
          subject: "core.settings",
          summary: { key: "x" },
        }),
      );
      expect(subject?.code).toBe("42501");
      const keyId = await insertKey(sales, "rest", {});
      const integration: Actor = { kind: "integration", userId: sales.userId, keyId, keyName: "k" };
      const keyed = await attempt(integration, (tx) =>
        beginOperation(tx, { kind: "profile_self", subject: "core.user", summary: { key: "x" } }),
      );
      expect(keyed?.code).toBe("42501");
    });

    it("files a person's own change only under profile_self, never under another subject's operation (2.6a review)", async () => {
      // Sales may write some model, so a `save` operation on it opens; their own name changed
      // under it would be filed under that subject.
      const model = uniqueSubject("t_selfsave");
      await grantSubject(model, "model", { sales: "write" });
      try {
        const filedElsewhere = await attempt(sales.actor, async (tx) => {
          await beginOperation(tx, { kind: "save", subject: model, summary: { key: "x" } });
          await tx`update app.core_profiles set display_name = 'Otra' where user_id = ${sales.userId}`;
        });
        expect(filedElsewhere).toMatchObject({
          code: "42501",
          message: "an own profile change belongs to a profile_self operation",
        });
        // The same change under profile_self goes through.
        const own = await attempt(sales.actor, async (tx) => {
          await beginOperation(tx, {
            kind: "profile_self",
            subject: "core.user",
            summary: { key: "x" },
          });
          await tx`update app.core_profiles set display_name = 'Otra' where user_id = ${sales.userId}`;
        });
        expect(own).toBeNull();
      } finally {
        await deleteSubjects([model]);
      }
    });

    it("refuses any other write under a profile_self operation, the admin's included", async () => {
      const error = await attempt(admin.actor, async (tx) => {
        await beginOperation(tx, {
          kind: "profile_self",
          subject: "core.user",
          summary: { key: "x" },
        });
        await tx`update app.core_profiles set display_name = 'X' where user_id = ${other.userId}`;
      });
      expect(error).toMatchObject({
        code: "42501",
        message: "a profile operation writes only its own profile",
      });
      const settings = await attempt(admin.actor, async (tx) => {
        await beginOperation(tx, {
          kind: "profile_self",
          subject: "core.user",
          summary: { key: "x" },
        });
        await tx`update app.core_settings set city = 'X'`;
      });
      expect(settings?.code).toBe("42501");
    });

    it("refuses a user session that claims to be a system job (app.audit_row)", async () => {
      // An audited table that RLS would let the user write (a fixture without policies), so the
      // audit trigger itself must refuse: without an operation, as `system`, it used to pass.
      const table = `t_forged_${Math.random().toString(36).slice(2, 10)}`;
      await asSystem(async (tx) => {
        await tx`create table ${tx("app." + table)} (id uuid primary key default gen_random_uuid(), name text)`;
        await tx`grant select, insert on ${tx("app." + table)} to authenticated`;
        await tx`select app.enable_audit(${"app." + table}::regclass, 'test.forged')`;
      });
      try {
        const forged = await attempt(sales.actor, async (tx) => {
          await tx`select set_config('app.actor_type', 'system', true)`;
          expect((await tx`select app.actor_type() as actor`)[0]?.actor).toBe("forged");
          await tx`insert into ${tx("app." + table)} (name) values ('Sistema')`;
        });
        expect(forged).toMatchObject({
          code: "42501",
          message: "a user session cannot act as a system job",
        });
        // Its own profile through RLS: the policy wants a person, so nothing is written either.
        let updated = -1;
        await attempt(sales.actor, async (tx) => {
          await tx`select set_config('app.actor_type', 'system', true)`;
          updated = (
            await tx`update app.core_profiles set display_name = 'Sistema' where user_id = ${sales.userId} returning 1`
          ).length;
        });
        expect(updated).toBe(0);
      } finally {
        await asSystem(async (tx) => {
          await tx`drop table ${tx("app." + table)}`;
          await tx`delete from app.core_audited_tables where table_name = ${"app." + table}`;
        });
      }
      // Nor can it open an operation or pass a permission check that way.
      const operation = await attempt(sales.actor, async (tx) => {
        await tx`select set_config('app.actor_type', 'system', true)`;
        await beginOperation(tx, { kind: "save", subject: "core.settings", summary: { key: "x" } });
      });
      expect(operation?.code).toBe("42501");
      const can = await withActor(sales.actor, async (tx) => {
        await tx`select set_config('app.actor_type', 'system', true)`;
        const [row] = await tx<
          { allowed: boolean }[]
        >`select app.can('core.user', 'read') as allowed`;
        return row?.allowed;
      });
      expect(can).toBe(false);
      // A real system job (the connection's own role) still writes, audited as `system`.
      await asSystem(
        (tx) =>
          tx`update app.core_profiles set display_name = 'Sistema' where user_id = ${other.userId}`,
      );
      expect((await profileOf(other)).display_name).toBe("Sistema");
    });
  });
});
