// The dashboard (stage 9a; docs/design.md 11.6, DIRECTRICES 2.6): which widgets each role gets
// from the slot `dashboard.widgets` (a person without the right sees no widget of it), and the
// core's "Recent operations" — only for holders of `audit`, newest first, agents and integrations
// by their key's name and owner. Plus the demo data the widgets show on a seeded database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { recentOperations } from "@/core/audit/recent";
import { actorText } from "@/core/audit/view";
import { closeDb, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createKey } from "@/core/keys";
import { createMemoryModuleStateStore } from "@/core/modules";
import type { Role } from "@/core/permissions";
import { lowStock } from "@/modules/inventory/low-stock";
import { demoBelowMinimum } from "@/modules/inventory/demo-seed.mts";
import { belowMinimum } from "@/modules/inventory/seed.mts";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const tag = `Panel ${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(skipDb)("dashboard", () => {
  let engine: Engine;
  const users = new Map<Role, TestUser>();
  const contacts: string[] = [];

  const user = (role: Role) => users.get(role) as TestUser;
  /** The widgets' owners (and spans) the slot hands to `actor`, in order. */
  const widgets = async (actor: Actor) =>
    (await engine.modules.slots.getSlotEntries("dashboard.widgets", actor)).map(
      (entry) => `${entry.owner}:${entry.span ?? 3}`,
    );

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    for (const role of ["admin", "manager", "sales", "warehouse", "readonly"] as const) {
      users.set(role, await createTestUser(role));
    }
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      if (contacts.length > 0) await tx`delete from app.crm_contacts where id in ${tx(contacts)}`;
    });
    await deleteTestUsers([...users.values()]);
    await closeFixtureDb();
    await closeDb();
  });

  describe("who sees which widget", () => {
    it("the admin and the manager get every widget, the core's Recent operations last", async () => {
      // The KPIs first (revenue, receivables, open deals), then the lists.
      const all = ["invoicing:3", "invoicing:3", "crm:3", "crm:6", "inventory:6", "core:12"];
      expect(await widgets(user("admin").actor)).toEqual(all);
      expect(await widgets(user("manager").actor)).toEqual(all);
    });

    it("sales and read-only people get the business widgets, not the audit's", async () => {
      for (const role of ["sales", "readonly"] as const) {
        const owners = await widgets(user(role).actor);
        expect(owners, role).toEqual([
          "invoicing:3",
          "invoicing:3",
          "crm:3",
          "crm:6",
          "inventory:6",
        ]);
      }
    });

    it("the warehouse gets only low stock: no deals, activities, invoices or operations", async () => {
      expect(await widgets(user("warehouse").actor)).toEqual(["inventory:6"]);
    });

    it("a module turned off takes its widgets with it", async () => {
      const store = createMemoryModuleStateStore({ invoicing: false, sales: false });
      const partial = await createEngine(modules, { moduleState: store });
      const owners = (
        await partial.modules.slots.getSlotEntries("dashboard.widgets", user("admin").actor)
      ).map((entry) => entry.owner);
      expect(owners).not.toContain("invoicing");
      expect(owners).toContain("core");
    });
  });

  describe("recent operations", () => {
    it("answers nothing to people without the audit capability", async () => {
      for (const role of ["sales", "warehouse", "readonly"] as const) {
        expect(await recentOperations(user(role).actor), role).toBeNull();
      }
    });

    it("lists the newest operations with an agent by its key's name and owner", async () => {
      const admin = user("admin");
      const key = await createKey(admin.actor, "mcp", `${tag} IA`, {
        models: { "crm.contact": "write" },
      });
      const agent: Actor = {
        kind: "agent",
        userId: admin.userId,
        keyId: key.key.id,
        keyName: key.key.name,
      };
      const saved = await engine.records.save(agent, "crm.contact", {
        values: { kind: "person", name: `${tag} cliente` },
      });
      contacts.push(saved.record.id);

      const recent = await recentOperations(admin.actor, 20);
      const mine = recent?.items.find((item) => item.id === saved.operationId);
      expect(mine).toMatchObject({
        kind: "save",
        status: "applied",
        subject: "crm.contact",
        actorType: "agent",
        keyName: `${tag} IA`,
        userId: admin.userId,
        recordCount: 1,
      });
      // Newest first.
      const times = (recent?.items ?? []).map((item) => Date.parse(item.createdAt));
      expect(times).toEqual([...times].sort((a, b) => b - a));
      // The widget's line: the key and its owner.
      const t = (key: string, params?: Record<string, string | number>) =>
        key === "audit.keyOf" ? `${params?.key} (de ${params?.person})` : key;
      expect(actorText(mine as NonNullable<typeof mine>, recent?.people ?? new Map(), { t })).toBe(
        `${tag} IA (de Prueba admin)`,
      );
    });

    it("never lists more than asked, and at most twenty", async () => {
      expect((await recentOperations(user("admin").actor, 2))?.items.length).toBeLessThanOrEqual(2);
      expect((await recentOperations(user("admin").actor, 500))?.items.length).toBeLessThanOrEqual(
        20,
      );
    });
  });

  describe("the demo data behind the widgets", () => {
    it("low stock lists the four seeded products below their minimum", async () => {
      const list = await lowStock(user("readonly").actor, 20);
      const ids = (list?.items ?? []).map((item) => item.id);
      for (const id of [...belowMinimum, ...demoBelowMinimum]) expect(ids).toContain(id);
    });

    it("the history has an agent's and an integration's operation, and an undo", async () => {
      const rows = await asSystem(
        (tx) => tx<{ actor_type: string; key_name: string | null; kind: string }[]>`
          select actor_type, key_name, kind from app.core_operations
          where key_name in ('Claude de Lucía', 'Tienda online')
            or (kind = 'undo' and user_id in (
              select p.user_id from app.core_profiles p join auth.users u on u.id = p.user_id
              where u.email = 'manager@woodoo.test'))
        `,
      );
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ actor_type: "agent", key_name: "Claude de Lucía" }),
          expect.objectContaining({ actor_type: "integration", key_name: "Tienda online" }),
          expect.objectContaining({ kind: "undo", actor_type: "human" }),
        ]),
      );
    });
  });
});
