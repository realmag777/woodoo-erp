import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import {
  can,
  canInTransaction,
  requirePermission,
  roles,
  type RequiredLevel,
  type Role,
} from "@/core/permissions";
import {
  closeFixtureDb,
  createTestUser,
  deleteSubjects,
  deleteTestUsers,
  fixtureDb,
  grantSubject,
  insertKey,
  setProfile,
  moduleDefaults,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

// app.can (DIRECTRICES 2.6): role defaults, inactive users, key ∩ role, revoked and expired
// keys, unknown subjects. Each check asks the database in a fresh transaction (no cache).
const ask = (actor: Actor, subject: string, level: RequiredLevel) =>
  withActor(actor, (tx) => canInTransaction(tx, subject, level));

const levels: RequiredLevel[] = ["read", "write", "delete"];
const rank = { none: 0, read: 1, write: 2, delete: 3 } as const;

describe.skipIf(skipDb)("app.can", () => {
  const users = new Map<Role, TestUser>();
  const extraUsers: TestUser[] = [];
  const model = uniqueSubject("t_model");

  beforeAll(async () => {
    // The defaults as `npm run db:sync-permissions` writes them (idempotent).
    for (const role of roles) users.set(role, await createTestUser(role));
    // A fixture model: admin delete, manager write, sales read, others none.
    await grantSubject(model, "model", {
      admin: "delete",
      manager: "write",
      sales: "read",
      warehouse: "none",
      readonly: "none",
    });
  });

  afterAll(async () => {
    await deleteTestUsers([...users.values(), ...extraUsers]);
    await deleteSubjects([model]);
    await closeFixtureDb();
    await closeDb();
  });

  const user = (role: Role) => users.get(role) as TestUser;

  describe("role defaults", () => {
    const matrix = moduleDefaults().rows;

    it.each(matrix)("$role on $subject is $level", async ({ role, subject, level }) => {
      for (const wanted of levels) {
        expect(await ask(user(role).actor, subject, wanted), `${role} ${subject} ${wanted}`).toBe(
          rank[level] >= rank[wanted],
        );
      }
    });

    it("gives the admin every capability of the core", async () => {
      for (const capability of ["settings", "users", "modules", "audit", "custom_fields"]) {
        expect(await ask(user("admin").actor, capability, "write")).toBe(true);
      }
    });

    it.each([
      ["admin", "delete"],
      ["manager", "write"],
      ["sales", "read"],
      ["warehouse", "none"],
      ["readonly", "none"],
    ] as const)("reads a model level from the table (%s: %s)", async (role, level) => {
      for (const wanted of levels) {
        expect(await ask(user(role).actor, model, wanted)).toBe(rank[level] >= rank[wanted]);
      }
    });
  });

  it("refuses an unknown subject and an unknown or empty level", async () => {
    expect(await ask(user("admin").actor, "no_such_subject", "read")).toBe(false);
    expect(await ask(user("admin").actor, model, "none" as RequiredLevel)).toBe(false);
    expect(await ask(user("admin").actor, model, "all" as RequiredLevel)).toBe(false);
  });

  it("refuses everything to an inactive user", async () => {
    const inactive = await createTestUser("admin", { active: false });
    extraUsers.push(inactive);
    expect(await ask(inactive.actor, "users", "write")).toBe(false);
    expect(await ask(inactive.actor, model, "read")).toBe(false);
  });

  it("refuses a user without a profile", async () => {
    const ghost: Actor = { kind: "human", userId: "00000000-0000-4000-8000-00000000abcd" };
    expect(await ask(ghost, "undo", "write")).toBe(false);
  });

  describe("access keys", () => {
    it("intersects the key map with the role: a key never exceeds its owner", async () => {
      const owner = await createTestUser("sales");
      extraUsers.push(owner);
      const keyId = await insertKey(owner, "mcp", {
        models: { [model]: "delete" },
        capabilities: { undo: true, users: true },
      });
      const agent: Actor = { kind: "agent", userId: owner.userId, keyId, keyName: "prueba" };

      expect(await ask(agent, model, "read")).toBe(true); // role read ∩ key delete
      expect(await ask(agent, model, "write")).toBe(false);
      expect(await ask(agent, "undo", "write")).toBe(true);
      expect(await ask(agent, "users", "write")).toBe(false); // sales has no `users`
    });

    it("limits the role to what the key grants", async () => {
      const owner = await createTestUser("manager");
      extraUsers.push(owner);
      const keyId = await insertKey(owner, "rest", { models: { [model]: "read" } });
      const integration: Actor = {
        kind: "integration",
        userId: owner.userId,
        keyId,
        keyName: "prueba",
      };

      expect(await ask(integration, model, "read")).toBe(true);
      expect(await ask(integration, model, "write")).toBe(false); // role write ∩ key read
      expect(await ask(integration, "undo", "write")).toBe(false); // not in the key map
    });

    it("grants nothing with the default empty map", async () => {
      const owner = await createTestUser("admin");
      extraUsers.push(owner);
      const keyId = await insertKey(owner, "mcp", {});
      const agent: Actor = { kind: "agent", userId: owner.userId, keyId, keyName: "prueba" };
      expect(await ask(agent, model, "read")).toBe(false);
      expect(await ask(agent, "settings", "write")).toBe(false);
    });

    it("follows a role downgrade and a deactivation of the owner", async () => {
      const owner = await createTestUser("manager");
      extraUsers.push(owner);
      const keyId = await insertKey(owner, "mcp", { models: { [model]: "delete" } });
      const agent: Actor = { kind: "agent", userId: owner.userId, keyId, keyName: "prueba" };
      expect(await ask(agent, model, "write")).toBe(true);

      await setProfile(owner, { role: "readonly" });
      expect(await ask(agent, model, "read")).toBe(false);

      await setProfile(owner, { role: "manager", active: false });
      expect(await ask(agent, model, "read")).toBe(false);
    });

    it("refuses a revoked key, an expired key and a key of the wrong type", async () => {
      const owner = await createTestUser("admin");
      extraUsers.push(owner);
      const map = { models: { [model]: "delete" } };
      const revoked = await insertKey(owner, "mcp", map, { revoked: true });
      const expired = await insertKey(owner, "mcp", map, { expired: true });
      const restKey = await insertKey(owner, "rest", map);
      const agentWith = (keyId: string): Actor => ({
        kind: "agent",
        userId: owner.userId,
        keyId,
        keyName: "prueba",
      });

      expect(await ask(agentWith(revoked), model, "read")).toBe(false);
      expect(await ask(agentWith(expired), model, "read")).toBe(false);
      expect(await ask(agentWith(restKey), model, "read")).toBe(false); // MCP actor, REST key
    });

    it("never gives a key the core admin capabilities, even with a forged map", async () => {
      const owner = await createTestUser("admin");
      extraUsers.push(owner);
      const forged = {
        capabilities: { users: true, settings: true, modules: true, audit: true, bulk: true },
      };
      for (const type of ["mcp", "rest"] as const) {
        const keyId = await insertKey(owner, type, forged);
        const actor: Actor = {
          kind: type === "mcp" ? "agent" : "integration",
          userId: owner.userId,
          keyId,
          keyName: "prueba",
        };
        for (const capability of ["users", "settings", "modules", "audit"]) {
          expect(await ask(actor, capability, "write"), `${type} ${capability}`).toBe(false);
        }
        expect(await ask(actor, "bulk", "write")).toBe(true); // key-allowed capability
      }
      // The owner, as a person, keeps them.
      expect(await ask(owner.actor, "users", "write")).toBe(true);
    });

    it("refuses a capability that is not key-allowed in the subjects table", async () => {
      const owner = await createTestUser("admin");
      extraUsers.push(owner);
      const capability = uniqueSubject("t_cap");
      await grantSubject(capability, "capability", { admin: "write" }, { keyAllowed: false });
      try {
        const keyId = await insertKey(owner, "mcp", { capabilities: { [capability]: true } });
        const agent: Actor = { kind: "agent", userId: owner.userId, keyId, keyName: "prueba" };
        expect(await ask(owner.actor, capability, "write")).toBe(true);
        expect(await ask(agent, capability, "write")).toBe(false);

        await fixtureDb()`
          update app.core_permission_subjects set key_allowed = true where subject = ${capability}
        `;
        expect(await ask(agent, capability, "write")).toBe(true);
      } finally {
        await deleteSubjects([capability]);
      }
    });

    it("never gives a key an admin capability named as a model in a forged map", async () => {
      const owner = await createTestUser("admin");
      extraUsers.push(owner);
      const keyId = await insertKey(owner, "mcp", {
        models: { users: "delete", settings: "delete", modules: "delete", audit: "delete" },
        capabilities: { users: true },
      });
      const agent: Actor = { kind: "agent", userId: owner.userId, keyId, keyName: "prueba" };
      for (const subject of ["users", "settings", "modules", "audit"]) {
        for (const wanted of levels) expect(await ask(agent, subject, wanted)).toBe(false);
      }
    });

    it("refuses another user's key (IDOR on the key id)", async () => {
      const owner = await createTestUser("admin");
      const other = await createTestUser("admin");
      extraUsers.push(owner, other);
      const keyId = await insertKey(owner, "mcp", { models: { [model]: "delete" } });
      const stolen: Actor = { kind: "agent", userId: other.userId, keyId, keyName: "prueba" };
      expect(await ask(stolen, model, "read")).toBe(false);
    });
  });

  describe("TypeScript mirror", () => {
    it("answers like app.can and caches per actor object", async () => {
      const actor = { ...user("manager").actor };
      expect(await can(actor, model, "write")).toBe(true);
      expect(await can(actor, model, "delete")).toBe(false);

      // Same actor object: cached. A fresh object (next request) asks again.
      await setProfile(user("manager"), { role: "readonly" });
      expect(await can(actor, model, "write")).toBe(true);
      expect(await can({ ...actor }, model, "write")).toBe(false);
      await setProfile(user("manager"), { role: "manager" });
    });

    it("requirePermission throws a forbidden PermissionError", async () => {
      await expect(
        requirePermission({ ...user("sales").actor }, model, "write"),
      ).rejects.toMatchObject({
        code: "forbidden",
        messageKey: "errors.permissions.forbidden",
      });
      await expect(
        requirePermission({ ...user("sales").actor }, model, "read"),
      ).resolves.toBeUndefined();
    });
  });
});
