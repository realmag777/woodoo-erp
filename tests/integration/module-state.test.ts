import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, type Actor } from "@/core/db";
import { createPostgresModuleStateStore } from "@/core/modules/postgres-state";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

// Module state in Postgres (DIRECTRICES 1.7): RLS refuses changes without `modules`.
describe.skipIf(skipDb)("Postgres module state store", () => {
  let admin: TestUser;
  let manager: TestUser;
  const moduleId = uniqueSubject("zz_mod");
  let clock = 0;
  const store = createPostgresModuleStateStore<Actor>({
    actorOf: (actor) => actor,
    now: () => clock,
  });

  beforeAll(async () => {
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
  });

  afterAll(async () => {
    await fixtureDb()`delete from app.core_module_state where module_id = ${moduleId}`;
    await deleteTestUsers([admin, manager]);
    await closeFixtureDb();
    await closeDb();
  });

  it("stores a change made with the modules capability", async () => {
    await store.setEnabled(moduleId, false, admin.actor);
    expect((await store.getEnabled())[moduleId]).toBe(false);

    await store.setEnabled(moduleId, true, admin.actor);
    expect((await store.getEnabled())[moduleId]).toBe(true);

    const [row] = await fixtureDb()`
      select updated_by from app.core_module_state where module_id = ${moduleId}
    `;
    expect(row?.updated_by).toBe(admin.userId);
  });

  it("refuses a change without the modules capability (RLS)", async () => {
    await expect(store.setEnabled(moduleId, false, manager.actor)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await store.getEnabled())[moduleId]).toBe(true);
  });

  it("serves reads from a short cache that this process invalidates on change", async () => {
    const before = await store.getEnabled();
    await fixtureDb()`update app.core_module_state set enabled = false where module_id = ${moduleId}`;

    clock += 5_000;
    expect(await store.getEnabled()).toBe(before); // still cached
    clock += 6_000;
    expect((await store.getEnabled())[moduleId]).toBe(false); // expired after 10 s

    await store.setEnabled(moduleId, true, admin.actor);
    expect((await store.getEnabled())[moduleId]).toBe(true); // invalidated by the write
  });
});
