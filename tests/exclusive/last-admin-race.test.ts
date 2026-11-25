// The last-admin guard under a real race (stage 2.6b review; DIRECTRICES 2.6): the only two active
// admins deactivate each other at the same moment, on two connections. Exactly one wins: the
// guard's transaction lock makes the second wait until the first commits, and its check then
// sees that commit. This relies on READ COMMITTED (Postgres' default, the app's and the
// pooler's): each statement after the lock takes a new snapshot.
//
// It runs in the "exclusive" project (vitest.config.mts), after every other test file. The real
// admins (the demo admin among them) step aside for the race by ROLE, never by active flag: a
// deactivation would end their sessions and disable their access keys
// (app.core_profiles_deactivated), and reactivating brings neither back. A role change touches
// neither; it is put back in afterAll, and tests/global-setup.ts puts the demo users' roles and
// active flags back from supabase/seed-users.json before every run, should a run die midway. The
// last test proves that a real admin's session and key survive it.
//
// Considered instead: a scratch database built from the migrations (heavy for one test: a second
// stack of the whole schema, the Auth tables, the pooler) and a test-only setting that the
// production guard would honour (a test hook in production code: refused).
import { randomUUID } from "node:crypto";

import type { TransactionSql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, type Tx } from "@/core/db";
import { applyActor } from "@/core/db/actor";
import seed from "@/supabase/seed-users.json";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const demoAdminEmail = seed.users.find((user) => user.role === "admin")?.email ?? "";

describe.skipIf(skipDb)("the last active admin under concurrent demotions", () => {
  let first: TestUser;
  let second: TestUser;
  let others: string[] = [];
  // A session and an access key of the demo admin, which the race must leave alone.
  let demoAdmin: TestUser | null = null;
  let probeSession = "";
  let probeKey = "";

  beforeAll(async () => {
    const [found] = await fixtureDb()<{ id: string }[]>`
      select id::text from auth.users where email = ${demoAdminEmail}
    `;
    if (found) {
      demoAdmin = { userId: found.id, actor: { kind: "human", userId: found.id } };
      probeSession = randomUUID();
      await fixtureDb()`
        insert into auth.sessions (id, user_id, created_at, updated_at)
        values (${probeSession}, ${found.id}, now(), now())
      `;
      probeKey = await insertKey(demoAdmin, "mcp", {});
    }
    first = await createTestUser("admin");
    second = await createTestUser("admin");
    // Every other active admin steps aside for the race — by role, see above.
    others = (
      await asSystem(
        (tx) => tx<{ user_id: string }[]>`
          update app.core_profiles set role = 'manager'
          where role = 'admin' and is_active and user_id not in (${first.userId}, ${second.userId})
          returning user_id::text
        `,
      )
    ).map((row) => row.user_id);
  });

  afterAll(async () => {
    if (others.length > 0) {
      await asSystem(
        (tx) => tx`update app.core_profiles set role = 'admin' where user_id in ${tx(others)}`,
      );
    }
    if (probeKey) await fixtureDb()`delete from app.core_access_keys where id = ${probeKey}`;
    if (probeSession) await fixtureDb()`delete from auth.sessions where id = ${probeSession}`;
    await asSystem(
      (tx) =>
        tx`update app.core_profiles set is_active = true where user_id in (${first.userId}, ${second.userId})`,
    );
    await deleteTestUsers([first, second]);
    await closeFixtureDb();
    await closeDb();
  });

  /** One admin deactivating the other inside an operation, on its own connection. */
  const deactivate = (tx: TransactionSql, by: TestUser, target: TestUser) =>
    (async () => {
      await applyActor(tx as unknown as Tx, by.actor);
      const [row] = await tx<
        { id: string }[]
      >`select app.operation_begin('save', 'core.user') as id`;
      await tx`update app.core_profiles set is_active = false where user_id = ${target.userId}`;
      return (row as { id: string }).id;
    })();

  it("lets exactly one of two crossed deactivations through", async () => {
    const sql = fixtureDb();
    let letFirstCommit = () => {};
    const firstMayCommit = new Promise<void>((resolve) => (letFirstCommit = resolve));
    let firstDeactivated = () => {};
    const firstHasDeactivated = new Promise<void>((resolve) => (firstDeactivated = resolve));

    // First: deactivates second (second is still active in its view), then holds its
    // transaction — and the guard's lock — open.
    const winner = sql.begin(async (tx) => {
      const operation = await deactivate(tx, first, second);
      firstDeactivated();
      await firstMayCommit;
      await tx`select app.operation_finish(${operation}, 'applied')`;
    });
    await firstHasDeactivated;

    // Second, at the same time: deactivates first; the guard waits for the lock.
    let settled = false;
    const loser = sql
      .begin(async (tx) => {
        const operation = await deactivate(tx, second, first);
        await tx`select app.operation_finish(${operation}, 'applied')`;
      })
      .finally(() => {
        settled = true;
      });
    loser.catch(() => {});

    // Really concurrent: second waits on the guard's advisory lock while first is open.
    let waiting = 0;
    for (let attempt = 0; attempt < 50 && waiting === 0; attempt++) {
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted
      `;
      waiting = row?.n ?? 0;
      if (waiting === 0) await sleep(100);
    }
    expect(waiting).toBeGreaterThan(0);
    expect(settled).toBe(false);

    letFirstCommit();
    await winner;
    await expect(loser).rejects.toMatchObject({
      code: "23514",
      constraint_name: "core_profiles_last_admin",
    });

    const rows = await sql<{ user_id: string; is_active: boolean }[]>`
      select user_id::text, is_active from app.core_profiles
      where user_id in (${first.userId}, ${second.userId})
    `;
    const active = Object.fromEntries(rows.map((row) => [row.user_id, row.is_active]));
    expect(active).toEqual({ [first.userId]: true, [second.userId]: false });
  });

  it("leaves the real admins active, with their sessions and access keys", async () => {
    // Stood aside by role only: still active, nothing ended or disabled.
    if (others.length > 0) {
      const [active] = await fixtureDb()<{ n: number }[]>`
        select count(*)::int as n from app.core_profiles
        where user_id in ${fixtureDb()(others)} and is_active
      `;
      expect(active?.n).toBe(others.length);
    }
    if (!demoAdmin) return;
    expect(others).toContain(demoAdmin.userId);
    const [session] = await fixtureDb()<{ n: number }[]>`
      select count(*)::int as n from auth.sessions where id = ${probeSession}
    `;
    expect(session?.n).toBe(1);
    const [key] = await fixtureDb()<{ disabled_at: Date | null; revoked_at: Date | null }[]>`
      select disabled_at, revoked_at from app.core_access_keys where id = ${probeKey}
    `;
    expect(key).toEqual({ disabled_at: null, revoked_at: null });
  });
});
