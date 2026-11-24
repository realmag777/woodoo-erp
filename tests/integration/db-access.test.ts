import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, withAnonymous, withSystem, type Actor, type Tx } from "@/core/db";
import { sqlClient } from "@/core/db/client";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

// DIRECTRICES 2.7: requests run as role `authenticated` with the actor's claims, through the
// pooler in transaction mode, with transaction-local settings only.

interface Context {
  current_user: string;
  uid: string | null;
  claims: string;
  actor_type: string;
  key_id: string;
  key_name: string;
  operation_id: string;
  system_job: string;
  pid: number;
}

const contextQuery = (tx: Tx) => tx<Context[]>`
  select
    current_user::text as current_user,
    auth.uid()::text as uid,
    coalesce(current_setting('request.jwt.claims', true), '') as claims,
    coalesce(current_setting('app.actor_type', true), '') as actor_type,
    coalesce(current_setting('app.key_id', true), '') as key_id,
    coalesce(current_setting('app.key_name', true), '') as key_name,
    coalesce(current_setting('app.operation_id', true), '') as operation_id,
    coalesce(current_setting('app.system_job', true), '') as system_job,
    pg_backend_pid() as pid
`;

function poolerPort(): string {
  const config = readFileSync(new URL("../../supabase/config.toml", import.meta.url), "utf8");
  const section = config.split(/^\[db\.pooler\]\s*$/m)[1] ?? "";
  return section.match(/^port\s*=\s*(\d+)/m)?.[1] ?? "";
}

describe.skipIf(skipDb)("data access layer", () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser("sales");
    bob = await createTestUser("warehouse");
  });

  afterAll(async () => {
    await deleteTestUsers([alice, bob]);
    await closeFixtureDb();
    await closeDb();
  });

  it("connects through the pooler in transaction mode, not the direct port", () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    expect(url.port).toBe(poolerPort());
    expect(url.username).toMatch(/^postgres\.[\w-]+$/); // tenant-qualified pooler user
    expect(process.env.DATABASE_URL).not.toBe(process.env.DATABASE_DIRECT_URL);
  });

  it("runs withActor as authenticated with the actor's claims and settings", async () => {
    const [row] = await withActor(alice.actor, (tx) => contextQuery(tx));

    expect(row).toMatchObject({
      current_user: "authenticated",
      uid: alice.userId,
      actor_type: "human",
      key_id: "",
      key_name: "",
      operation_id: "",
    });
    expect(JSON.parse(row?.claims ?? "{}")).toEqual({
      sub: alice.userId,
      role: "authenticated",
      aud: "authenticated",
    });
  });

  it("sets key id and name for agents and integrations", async () => {
    const keyId = "00000000-0000-4000-8000-000000000001";
    const agent: Actor = { kind: "agent", userId: alice.userId, keyId, keyName: "Claude" };
    const [row] = await withActor(agent, (tx) => contextQuery(tx));

    expect(row).toMatchObject({ actor_type: "agent", key_id: keyId, key_name: "Claude" });
  });

  it("refuses a malformed actor before touching the database", async () => {
    const bad = { kind: "human", userId: "not-a-uuid" } as unknown as Actor;
    await expect(withActor(bad, async () => "ran")).rejects.toThrow();
    const agentWithoutKey = { kind: "agent", userId: alice.userId } as unknown as Actor;
    await expect(withActor(agentWithoutKey, async () => "ran")).rejects.toThrow();
  });

  it("leaks nothing into the next transaction on the same pooled backend", async () => {
    // The pooler hands out backends freely. Touch many backends as Alice at once, then run
    // transactions until they land on one of those backends and check they start clean.
    const touched = await Promise.all(
      Array.from({ length: 30 }, () => withActor(alice.actor, (tx) => contextQuery(tx))),
    );
    const alicePids = new Set(touched.map(([row]) => row?.pid));

    const plain: Context[] = [];
    const asBob: Context[] = [];
    for (let i = 0; i < 500 && (plain.length < 3 || asBob.length < 3); i++) {
      const [row] = await sqlClient().begin((tx) => contextQuery(tx));
      if (row && alicePids.has(row.pid)) plain.push(row);
      const [bobRow] = await withActor(bob.actor, (tx) => contextQuery(tx));
      if (bobRow && alicePids.has(bobRow.pid)) asBob.push(bobRow);
    }

    expect(plain.length, "no plain transaction reached a backend Alice used").toBeGreaterThan(0);
    for (const row of plain) {
      expect(row).toMatchObject({
        current_user: "postgres",
        uid: null,
        claims: "",
        actor_type: "",
        key_id: "",
        key_name: "",
        operation_id: "",
      });
    }
    expect(asBob.length, "no transaction of Bob reached a backend Alice used").toBeGreaterThan(0);
    for (const row of asBob) {
      expect(row).toMatchObject({ current_user: "authenticated", uid: bob.userId });
    }
  });

  it("rolls back everything when the callback fails", async () => {
    await expect(
      withActor(alice.actor, async (tx) => {
        // A table without audit (profiles are audited and need an operation since 2.4).
        await tx`
          insert into app.core_access_keys (user_id, type, name, prefix, secret_hash)
          values (${alice.userId}, 'mcp', 'rollback', 'rollbak1', ${Buffer.alloc(32, 7)})
        `;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    const rows = await withActor(
      alice.actor,
      (tx) => tx`select id from app.core_access_keys where prefix = 'rollbak1'`,
    );
    expect(rows).toEqual([]);
  });

  it("runs withAnonymous as anon, without claims and without table access", async () => {
    const [row] = await withAnonymous((tx) => contextQuery(tx));
    expect(row).toMatchObject({ current_user: "anon", uid: null, claims: "" });

    await expect(
      withAnonymous((tx) => tx`select count(*) from app.core_profiles`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("runs withSystem as the connection role with actor type system", async () => {
    const [row] = await withSystem("permissions-sync", (tx) => contextQuery(tx));
    expect(row).toMatchObject({
      current_user: "postgres",
      uid: null,
      actor_type: "system",
      system_job: "permissions-sync",
    });
  });

  it("refuses an unknown system job", async () => {
    await expect(withSystem("anything" as "permissions-sync", async () => "ran")).rejects.toThrow();
  });
});
