// Audit of profile deletions (DIRECTRICES 3.4, stage 2.4): a write to an audited table without
// actor context is refused — also a delete that cascades from auth.users — except the delete
// Supabase Auth itself makes when its admin API removes a user (its own connection, session
// user supabase_auth_admin), which is recorded once, as actor type `system`, outside any
// operation.
import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const refusedWithoutContext = {
  code: "42501",
  message: expect.stringMatching(/without actor context/),
};

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run \`npm run env:local\``);
  return value;
}

/** Supabase Auth admin API (local stack only; the secret key comes from .env.local). */
async function authAdmin(method: "POST" | "DELETE", path: string, body?: object) {
  return fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users${path}`, {
    method,
    headers: {
      apikey: env("SUPABASE_SECRET_KEY"),
      Authorization: `Bearer ${env("SUPABASE_SECRET_KEY")}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe.skipIf(skipDb)("audit of profile deletions", () => {
  const cleanup: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(cleanup);
    await closeFixtureDb();
  });

  it("refuses a delete without actor context from the app's connection, directly and by cascade", async () => {
    const user = await createTestUser("readonly");
    cleanup.push(user);
    await expect(
      fixtureDb()`delete from app.core_profiles where user_id = ${user.userId}`,
    ).rejects.toMatchObject(refusedWithoutContext);
    await expect(
      fixtureDb()`delete from auth.users where id = ${user.userId}`,
    ).rejects.toMatchObject(refusedWithoutContext);
    const [still] = await fixtureDb()<{ n: number }[]>`
      select count(*)::int as n from app.core_profiles where user_id = ${user.userId}
    `;
    expect(still).toEqual({ n: 1 });
  });

  it("records the Auth admin API's deletion of a user once, as system, outside any operation", async () => {
    const created = await authAdmin("POST", "", {
      email: `audit-delete-${randomUUID()}@woodoo.test`,
      email_confirm: true,
    });
    expect(created.status).toBe(200);
    const userId = ((await created.json()) as { id: string }).id;
    await asSystem(
      (tx) => tx`
        insert into app.core_profiles (user_id, display_name, role)
        values (${userId}, 'Borrada por Auth', 'readonly')
      `,
    );

    const deleted = await authAdmin("DELETE", `/${userId}`);
    expect(deleted.status).toBe(200);

    const entries = await fixtureDb()<
      { subject: string; action: string; actor_type: string; operation_id: string | null }[]
    >`
      select subject, action, actor_type, operation_id from app.core_audit_log
      where table_name = 'app.core_profiles' and record_id = ${userId} and action = 'delete'
    `;
    expect(entries).toEqual([
      { subject: "core.user", action: "delete", actor_type: "system", operation_id: null },
    ]);
    const [gone] = await fixtureDb()<{ n: number }[]>`
      select count(*)::int as n from app.core_profiles where user_id = ${userId}
    `;
    expect(gone).toEqual({ n: 0 });
  });
});
