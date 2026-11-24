import { createHash } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createKey, listOwnKeys, revokeKey, verifyKey } from "@/core/keys";
import { parseKey } from "@/core/keys/format";
import {
  closeFixtureDb,
  deleteSubjects,
  grantSubject,
  uniqueSubject,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  setProfile,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

// Access keys (DIRECTRICES 2.6, 10.3): shown once, stored hashed, verified by type, revocable.

async function storedRow(id: string) {
  const [row] = await fixtureDb()<
    { secret_hash: Buffer; prefix: string; last_used_at: Date | null; row_text: string }[]
  >`select secret_hash, prefix, last_used_at, k::text as row_text from app.core_access_keys k where id = ${id}`;
  return row;
}

describe.skipIf(skipDb)("access keys", () => {
  let owner: TestUser;
  let other: TestUser;
  let admin: TestUser;
  const extra: TestUser[] = [];
  const model = uniqueSubject("t_keymodel");

  beforeAll(async () => {
    await grantSubject(model, "model", {});
    owner = await createTestUser("manager");
    other = await createTestUser("sales");
    admin = await createTestUser("admin");
  });

  afterAll(async () => {
    await deleteTestUsers([owner, other, admin, ...extra]);
    await deleteSubjects([model]);
    await closeFixtureDb();
    await closeDb();
  });

  it("returns the plaintext once and stores only the hash of the secret", async () => {
    const created = await createKey(owner.actor, "mcp", "Claude de escritorio", {
      models: { [model]: "read" },
    });
    const parsed = parseKey(created.plaintext);
    expect(parsed).toMatchObject({ type: "mcp", prefix: created.key.prefix });

    const row = await storedRow(created.key.id);
    expect(
      row?.secret_hash.equals(
        createHash("sha256")
          .update(parsed?.secret ?? "")
          .digest(),
      ),
    ).toBe(true);
    expect(row?.row_text).not.toContain(parsed?.secret);
    expect(created.key).not.toHaveProperty("secretHash");
    expect(created.key.permissions).toEqual({ models: { [model]: "read" }, capabilities: {} });

    const listed = await listOwnKeys(owner.actor);
    expect(listed.map((key) => key.id)).toContain(created.key.id);
    expect(JSON.stringify(listed)).not.toContain(parsed?.secret);
  });

  it("verifies a key by its type and returns the matching actor", async () => {
    const mcp = await createKey(owner.actor, "mcp", "agente");
    const rest = await createKey(owner.actor, "rest", "integración");

    expect(await verifyKey(mcp.plaintext, "mcp")).toEqual({
      kind: "agent",
      userId: owner.userId,
      keyId: mcp.key.id,
      keyName: "agente",
    });
    expect(await verifyKey(rest.plaintext, "rest")).toEqual({
      kind: "integration",
      userId: owner.userId,
      keyId: rest.key.id,
      keyName: "integración",
    });
    expect((await storedRow(mcp.key.id))?.last_used_at).toBeInstanceOf(Date);
  });

  it("refuses wrong type, unknown prefix, tampered secret and malformed keys", async () => {
    const created = await createKey(owner.actor, "mcp", "prueba");
    const parsed = parseKey(created.plaintext);
    const secret = parsed?.secret ?? "";
    const flipped = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;

    expect(await verifyKey(created.plaintext, "rest")).toBeNull();
    expect(await verifyKey(created.plaintext.replace("wd_mcp_", "wd_rest_"), "rest")).toBeNull();
    expect(await verifyKey(`wd_mcp_ZZZZZZZZ_${secret}`, "mcp")).toBeNull();
    expect(await verifyKey(`wd_mcp_${created.key.prefix}_${flipped}`, "mcp")).toBeNull();
    expect(await verifyKey(`${created.plaintext}x`, "mcp")).toBeNull();
    expect(await verifyKey("", "mcp")).toBeNull();
    expect(await verifyKey(42 as unknown as string, "mcp")).toBeNull();
  });

  it("refuses a revoked key, an expired key and a key of a deactivated owner", async () => {
    const revoked = await createKey(owner.actor, "rest", "revocada");
    expect(await revokeKey(owner.actor, revoked.key.id)).toBe(true);
    expect(await verifyKey(revoked.plaintext, "rest")).toBeNull();

    const expiring = await createKey(
      owner.actor,
      "rest",
      "caduca",
      {},
      {
        expiresAt: new Date(Date.now() + 60_000),
      },
    );
    await fixtureDb()`
      update app.core_access_keys set expires_at = now() - interval '1 second'
      where id = ${expiring.key.id}
    `;
    expect(await verifyKey(expiring.plaintext, "rest")).toBeNull();

    const leaver = await createTestUser("manager");
    extra.push(leaver);
    const leaverKey = await createKey(leaver.actor, "mcp", "se va");
    expect(await verifyKey(leaverKey.plaintext, "mcp")).not.toBeNull();
    await setProfile(leaver, { active: false });
    expect(await verifyKey(leaverKey.plaintext, "mcp")).toBeNull();
  });

  it("validates input and refuses agents and inactive users as creators", async () => {
    await expect(createKey(owner.actor, "mcp", "  ")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      createKey(owner.actor, "mcp", "x", { models: { contacts: "all" } } as never),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      createKey(owner.actor, "mcp", "x", {}, { expiresAt: new Date(Date.now() - 1000) }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createKey(owner.actor, "ftp" as "mcp", "x")).rejects.toMatchObject({
      code: "invalid_input",
    });

    // Core admin capabilities and capabilities not declared as key-allowed never go on a key.
    for (const capability of ["users", "settings", "modules", "audit"]) {
      await expect(
        createKey(admin.actor, "mcp", "admin", { capabilities: { [capability]: true } }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await expect(
        createKey(admin.actor, "rest", "admin", { capabilities: { [capability]: false } }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    // ...nor as a model, and models must be declared.
    for (const subject of ["users", "settings", "modules", "audit"]) {
      await expect(
        createKey(admin.actor, "mcp", "admin", { models: { [subject]: "delete" } }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(
      createKey(admin.actor, "rest", "x", { models: { zz_not_declared: "read" } }),
    ).rejects.toMatchObject({
      code: "invalid_input",
      params: { issues: ["permissions.models.zz_not_declared"] },
    });
    await expect(
      createKey(admin.actor, "rest", "x", { models: { bulk: "read" } }), // a capability
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      createKey(admin.actor, "mcp", "x", { capabilities: { zz_not_declared: true } }),
    ).rejects.toMatchObject({
      code: "invalid_input",
      params: { issues: ["permissions.capabilities.zz_not_declared"] },
    });
    const allowed = await createKey(admin.actor, "mcp", "masiva", {
      capabilities: { bulk: true, undo: true, custom_fields: false },
    });
    expect(allowed.key.permissions.capabilities).toEqual({
      bulk: true,
      undo: true,
      custom_fields: false,
    });

    const key = await createKey(owner.actor, "mcp", "agente");
    const agent = (await verifyKey(key.plaintext, "mcp")) as Actor;
    await expect(createKey(agent, "mcp", "hija")).rejects.toMatchObject({ code: "forbidden" });

    const inactive = await createTestUser("admin", { active: false });
    extra.push(inactive);
    await expect(createKey(inactive.actor, "mcp", "x")).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("lets only the owner and an admin with `users` revoke a key", async () => {
    const first = await createKey(owner.actor, "mcp", "uno");
    const second = await createKey(owner.actor, "mcp", "dos");

    expect(await revokeKey(other.actor, first.key.id)).toBe(false); // IDOR attempt
    expect(await verifyKey(first.plaintext, "mcp")).not.toBeNull();
    expect(await revokeKey(admin.actor, first.key.id)).toBe(true);
    expect(await revokeKey(owner.actor, second.key.id)).toBe(true);
    expect(await revokeKey(owner.actor, second.key.id)).toBe(false); // already revoked
    expect(await revokeKey(owner.actor, "not-a-uuid")).toBe(false);
  });

  it("shows a person only their own keys", async () => {
    const mine = await createKey(other.actor, "rest", "mía");
    const seen = await withActor(
      owner.actor,
      (tx) => tx`select id from app.core_access_keys where id = ${mine.key.id}`,
    );
    expect(seen).toHaveLength(0);
    expect((await listOwnKeys(owner.actor)).map((key) => key.id)).not.toContain(mine.key.id);
  });
});
