// The module manager with the fixture modules (stage 2.6b; DIRECTRICES 1.7, 3.4, 3.6, 14.1):
// fixture_alpha ← fixture_beta ← fixture_gamma (each needs the one before), the real Postgres
// state store, and the record service behind it. A toggle is one audited operation, refused by
// the registry rules (dependents, dependencies) and to anyone without `modules`; its undo
// follows the same rules and says what it turns on or off.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { ModuleError } from "@/core/modules";
import { canManageModules, listModules, setModuleEnabled } from "@/core/modules/manager";
import { syncModuleStates } from "@/core/modules/state-sync";
import { setModuleEnabledForView } from "@/core/modules/view";
import { PermissionError } from "@/core/permissions";
import { createViewContext } from "@/core/views/format";
import {
  applyUndoForView,
  previewUndoForView,
  saveRecordFromForm,
} from "@/core/views/record-actions";
import es from "@/messages/es.json";
import { fixtureAlpha } from "@/tests/fixtures/modules/fixture_alpha/manifest";
import { fixtureBeta } from "@/tests/fixtures/modules/fixture_beta/manifest";
import { fixtureGamma } from "@/tests/fixtures/modules/fixture_gamma/manifest";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const current = vi.hoisted(() => ({
  actor: null as null | { kind: "human"; userId: string },
  engine: null as unknown,
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.actor) throw new Error("no user");
    return { actor: current.actor, user: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: "http://127.0.0.1:3300" }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import { setModuleEnabledAction } from "@/app/_server/module-actions";

const translate = (key: string, params?: Record<string, string | number>) => {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));
};
const context = createViewContext("es", translate);
const ids = ["fixture_alpha", "fixture_beta", "fixture_gamma"];

async function auditOf(operationId: string | null) {
  return fixtureDb()<{ subject: string; action: string; user_id: string; actor_type: string }[]>`
    select subject, action, user_id::text, actor_type from app.core_audit_log
    where operation_id = ${operationId}
  `;
}

describe.skipIf(skipDb)("module manager", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  const as = (user: TestUser): Actor => ({ kind: "human", userId: user.userId });

  beforeAll(async () => {
    await asSystem((tx) => tx`delete from app.core_module_state where module_id in ${tx(ids)}`);
    // The permission sync gives installed modules their rows; gamma is left without one, like a
    // module added since the last sync.
    await asSystem((tx) => syncModuleStates(tx as never, ["fixture_alpha", "fixture_beta"]));
    engine = await createEngine([fixtureAlpha, fixtureBeta, fixtureGamma]);
    current.engine = engine;
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
  });

  afterAll(async () => {
    await asSystem((tx) => tx`delete from app.core_module_state where module_id in ${tx(ids)}`);
    await deleteTestUsers([admin, manager]);
    await closeFixtureDb();
    await closeDb();
  });

  it("lists the installed modules with their dependencies and dependents", async () => {
    expect(await listModules(engine, as(admin))).toEqual([
      expect.objectContaining({
        id: "fixture_alpha",
        version: "1.0.0",
        dependencies: [],
        dependents: ["fixture_beta"],
        enabled: true,
      }),
      expect.objectContaining({
        id: "fixture_beta",
        dependencies: ["fixture_alpha"],
        dependents: ["fixture_gamma"],
      }),
      expect.objectContaining({ id: "fixture_gamma", dependents: [], enabled: true }),
    ]);
  });

  it("refuses everyone without the modules capability: listing, toggling, the server action", async () => {
    expect(await canManageModules(as(manager))).toBe(false);
    expect(await canManageModules(as(admin))).toBe(true);
    await expect(listModules(engine, as(manager))).rejects.toBeInstanceOf(PermissionError);
    await expect(
      setModuleEnabled(engine, as(manager), { id: "fixture_gamma", enabled: false }),
    ).rejects.toBeInstanceOf(PermissionError);
    current.actor = { kind: "human", userId: manager.userId };
    try {
      expect(await setModuleEnabledAction({ id: "fixture_gamma", enabled: false })).toEqual({
        status: "error",
        message: "errors.permissions.forbidden",
      });
    } finally {
      current.actor = null;
    }
    expect(engine.modules.isEnabled("fixture_gamma")).toBe(true);
  });

  it("refuses every generic write path, the admin's included: only the manager writes it", async () => {
    const [row] = await fixtureDb()<{ id: string }[]>`
      select id::text from app.core_module_state where module_id = 'fixture_alpha'
    `;
    const id = (row as { id: string }).id;
    // A generic save would skip the registry's rule (beta and gamma need alpha).
    await expect(
      engine.records.save(as(admin), "core.module_state", { id, values: { enabled: false } }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      engine.changes.preview(as(admin), {
        subject: "core.module_state",
        items: [{ op: "update", id, patch: { enabled: false } }],
      }),
    ).rejects.toMatchObject({ code: "unsupported" });
    const form = new FormData();
    form.set("__subject", "core.module_state");
    form.set("__id", id);
    form.set("module_id", "fixture_alpha");
    expect(await saveRecordFromForm(engine, as(admin), form, context)).toEqual({
      status: "error",
      formError: es.errors.records.unsupported,
    });
    expect(engine.modules.isEnabled("fixture_alpha")).toBe(true);
  });

  it("refuses to turn off a module others need, naming them", async () => {
    await expect(
      setModuleEnabled(engine, as(admin), { id: "fixture_alpha", enabled: false }),
    ).rejects.toMatchObject({ code: "module_has_enabled_dependents" });
    const state = await setModuleEnabledForView(
      engine,
      as(admin),
      { id: "fixture_beta", enabled: false },
      context,
    );
    expect(state).toEqual({
      status: "error",
      message: translate("errors.modules.hasEnabledDependents", {
        module: "fixture_beta",
        dependents: "fixture_gamma",
      }),
    });
    await expect(
      setModuleEnabled(engine, as(admin), { id: "no_such_module", enabled: false }),
    ).rejects.toBeInstanceOf(ModuleError);
  });

  it("turns modules off and on as one audited operation each, in dependency order", async () => {
    // gamma has no row yet: registered first (enabled, its state already), then turned off.
    const gamma = await setModuleEnabledForView(
      engine,
      as(admin),
      { id: "fixture_gamma", enabled: false },
      context,
    );
    expect(gamma).toMatchObject({ status: "done", message: es.settings.modules.disabledDone });
    expect(engine.modules.isEnabled("fixture_gamma")).toBe(false);

    const beta = await setModuleEnabled(engine, as(admin), { id: "fixture_beta", enabled: false });
    const audit = await auditOf(beta.operationId);
    expect(audit).toEqual([
      {
        subject: "core.module_state",
        action: "update",
        user_id: admin.userId,
        actor_type: "human",
      },
    ]);
    // An enabled dependency is required to turn one on again.
    await expect(
      setModuleEnabled(engine, as(admin), { id: "fixture_gamma", enabled: true }),
    ).rejects.toMatchObject({ code: "module_dependency_disabled" });

    current.actor = { kind: "human", userId: admin.userId };
    try {
      expect(await setModuleEnabledAction({ id: "fixture_alpha", enabled: false })).toMatchObject({
        status: "done",
        operationId: expect.any(String),
      });
    } finally {
      current.actor = null;
    }
    const [states] = await fixtureDb()<{ states: Record<string, boolean> }[]>`
      select jsonb_object_agg(module_id, enabled) as states from app.module_states()
      where module_id in ${fixtureDb()(ids)}
    `;
    expect(states?.states).toEqual({
      fixture_alpha: false,
      fixture_beta: false,
      fixture_gamma: false,
    });
  });

  it("undoes a toggle by the same rules, and says in the preview what it turns on", async () => {
    const [{ betaOff, alphaOff } = { betaOff: "", alphaOff: "" }] = await fixtureDb()<
      { betaOff: string; alphaOff: string }[]
    >`
      select
        (select o.id::text from app.core_operations o
          join app.core_audit_log a on a.operation_id = o.id
          join app.core_module_state s on s.id = a.record_id
          where s.module_id = 'fixture_beta' and o.user_id = ${admin.userId}
          order by o.created_at desc limit 1) as "betaOff",
        (select o.id::text from app.core_operations o
          join app.core_audit_log a on a.operation_id = o.id
          join app.core_module_state s on s.id = a.record_id
          where s.module_id = 'fixture_alpha' and o.user_id = ${admin.userId}
          order by o.created_at desc limit 1) as "alphaOff"
    `;
    // beta back on while alpha is off would break the registry's rule: refused, explained.
    const refused = await previewUndoForView(engine, as(admin), betaOff, context);
    expect(refused).toEqual({ status: "refused", message: es.settings.modules.undoRefused });

    const ready = await previewUndoForView(engine, as(admin), alphaOff, context);
    expect(ready.status).toBe("ready");
    expect(ready.notes).toEqual([
      es.settings.modules.undoEnables.replace("{module}", "fixture_alpha"),
    ]);
    const applied = await applyUndoForView(
      engine,
      as(admin),
      { token: ready.token, count: ready.count },
      context,
    );
    expect(applied.status).toBe("applied");
    await engine.modules.refresh();
    expect(engine.modules.isEnabled("fixture_alpha")).toBe(true);

    // Now beta's undo is allowed.
    const now = await previewUndoForView(engine, as(admin), betaOff, context);
    expect(now.status).toBe("ready");
  });
});
