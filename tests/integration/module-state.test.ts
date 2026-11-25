import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { createPostgresModuleStateStore } from "@/core/modules/postgres-state";
import { writeModuleState } from "@/core/modules/state-writer";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

// Module state in Postgres (DIRECTRICES 1.7, 3.4, 3.6): every change is one operation of the
// record service, audited as the person (subject core.module_state) and refused by RLS without
// the `modules` capability; reads are cached briefly.
describe.skipIf(skipDb)("Postgres module state store", () => {
  let admin: TestUser;
  let manager: TestUser;
  let engine: Engine;
  const moduleId = uniqueSubject("zz_mod");
  let clock = 0;
  let store: ReturnType<typeof createPostgresModuleStateStore<Actor>>;

  beforeAll(async () => {
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    store = createPostgresModuleStateStore<Actor>({
      actorOf: (actor) => actor,
      write: (actor, id, enabled) => writeModuleState(engine.records, actor, id, enabled),
      now: () => clock,
    });
  });

  afterAll(async () => {
    await asSystem((tx) => tx`delete from app.core_module_state where module_id = ${moduleId}`);
    await deleteTestUsers([admin, manager]);
    await closeFixtureDb();
    await closeDb();
  });

  it("stores a change made with the modules capability as one audited operation", async () => {
    // No row yet: the module is enabled, and enabling it changes nothing.
    expect(await store.setEnabled(moduleId, true, admin.actor)).toEqual({ operationId: null });

    const off = await store.setEnabled(moduleId, false, admin.actor);
    expect(off.operationId).toEqual(expect.any(String));
    expect((await store.getEnabled())[moduleId]).toBe(false);

    const on = await store.setEnabled(moduleId, true, admin.actor);
    expect((await store.getEnabled())[moduleId]).toBe(true);

    const [row] = await fixtureDb()<{ id: string; updated_by: string }[]>`
      select id::text, updated_by::text from app.core_module_state where module_id = ${moduleId}
    `;
    expect(row?.updated_by).toBe(admin.userId);
    // The first change registered the row (enabled, as every module without one), then turned
    // it off: two operations; turning it on again: one more.
    const entries = await fixtureDb()<
      { operation_id: string; action: string; actor_type: string; user_id: string }[]
    >`
      select operation_id::text, action, actor_type, user_id::text from app.core_audit_log
      where subject = 'core.module_state' and record_id = ${row?.id as string}
      order by id
    `;
    expect(entries.map((entry) => entry.action)).toEqual(["insert", "update", "update"]);
    expect(entries.slice(1).map((entry) => entry.operation_id)).toEqual([
      off.operationId,
      on.operationId,
    ]);
    expect(entries.every((e) => e.actor_type === "human" && e.user_id === admin.userId)).toBe(true);
  });

  it("refuses a change without the modules capability (service and RLS)", async () => {
    await expect(store.setEnabled(moduleId, false, manager.actor)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await store.getEnabled())[moduleId]).toBe(true);
  });

  it("serves reads from a short cache that this process invalidates on change", async () => {
    const before = await store.getEnabled();
    await asSystem(
      (tx) => tx`update app.core_module_state set enabled = false where module_id = ${moduleId}`,
    );

    clock += 5_000;
    expect(await store.getEnabled()).toBe(before); // still cached
    clock += 6_000;
    expect((await store.getEnabled())[moduleId]).toBe(false); // expired after 10 s

    await store.setEnabled(moduleId, true, admin.actor);
    expect((await store.getEnabled())[moduleId]).toBe(true); // invalidated by the write
  });
});
