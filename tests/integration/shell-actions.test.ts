// The shell's server actions against the database (DIRECTRICES 2.4, 4.3, 14.1, 14.2, 14.3).
// Palette record search: the admin finds a user by name and by e-mail; a person without read on
// `core.user` (sales, read-only) finds nobody — not through the core search, not through the
// server action, not even their own profile — and RLS refuses the rows directly too; hostile
// search text stays text; the per-person rate limit answers "limited" before any query.
// Language switch: a signed-in person's choice is one profile_self operation on their own
// profile, audited as them; a guest only gets the cookie; cross-site requests change nothing.
import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import {
  paletteSearchBucket,
  paletteSearchLimit,
  searchPalette,
  type PaletteSearchDeps,
} from "@/core/palette/search";
import { can, PermissionError } from "@/core/permissions";
import { rateLimit } from "@/core/rate-limit";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const current = vi.hoisted(() => ({
  actor: null as null | { kind: "human"; userId: string },
  engine: null as unknown,
  origin: "http://127.0.0.1:3300",
  setCookie: vi.fn(),
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.actor) throw new Error("no user");
    return { actor: current.actor, user: {} };
  },
  getCurrentUser: async () => (current.actor ? { actor: current.actor, user: {} } : null),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: current.origin }),
  cookies: async () => ({ set: current.setCookie }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import { searchPaletteAction, setLanguageAction } from "@/app/_server/shell-actions";

describe.skipIf(skipDb)("palette record search", () => {
  let engine: Engine;
  let admin: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let target: TestUser;
  const marker = `Palomitas${randomBytes(4).toString("hex")}`;
  const as = (user: TestUser): Actor => ({ kind: "human", userId: user.userId });

  // Real ports: the actor's `can` (app.can) and the Postgres rate limiter.
  const deps = (): PaletteSearchDeps => ({
    engine,
    can: (actor, subject, level) => can(actor, subject, level),
    rateLimit,
    label: (key) => key,
  });

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    current.engine = engine;
    admin = await createTestUser("admin");
    sales = await createTestUser("sales");
    readonly = await createTestUser("readonly");
    target = await createTestUser("warehouse");
    await asSystem(
      (tx) =>
        tx`update app.core_profiles set display_name = ${`Ana ${marker}`} where user_id = ${target.userId}`,
    );
    // Sales gets a name with the marker too: they must not even find themselves.
    await asSystem(
      (tx) =>
        tx`update app.core_profiles set display_name = ${`Carmen ${marker}`} where user_id = ${sales.userId}`,
    );
  });

  afterAll(async () => {
    current.engine = null;
    await deleteTestUsers([admin, sales, readonly, target]);
    await closeFixtureDb();
    await closeDb();
  });

  it("finds users by name and by e-mail for the admin, with title, model and link", async () => {
    const byName = await searchPalette(deps(), as(admin), `  ana ${marker.toLowerCase()} `);
    expect(byName).toEqual({
      status: "ok",
      records: [
        {
          subject: "core.user",
          id: target.userId,
          title: `Ana ${marker}`,
          model: "models.core_user.singular",
          href: `/settings/users/${target.userId}`,
        },
      ],
    });
    const byEmail = await searchPalette(deps(), as(admin), `test-${target.userId}`);
    expect(byEmail.status === "ok" && byEmail.records.map((r) => r.id)).toEqual([target.userId]);
  });

  it("finds nobody for people without read on core.user, not even themselves", async () => {
    for (const user of [sales, readonly]) {
      expect(await can(as(user), "core.user", "read")).toBe(false);
      expect(await searchPalette(deps(), as(user), marker)).toEqual({ status: "ok", records: [] });
      // The data service refuses the query itself…
      await expect(
        engine.data.searchTitles(as(user), "core.user", marker, 5),
      ).rejects.toBeInstanceOf(PermissionError);
    }
    // …and RLS shows them no other profile with the marker (their own row aside).
    const rows = await withActor(
      as(sales),
      (tx) =>
        tx<{ user_id: string }[]>`
          select user_id::text from app.core_profiles where display_name like ${`%${marker}%`}
        `,
    );
    expect(rows.map((row) => row.user_id)).not.toContain(target.userId);
  });

  it("runs as the signed-in person through the server action, same origin only", async () => {
    try {
      current.actor = { kind: "human", userId: sales.userId };
      expect(await searchPaletteAction(marker)).toEqual({ status: "ok", records: [] });
      current.actor = { kind: "human", userId: admin.userId };
      const found = await searchPaletteAction(marker);
      expect(found.status === "ok" && found.records.map((r) => r.id).sort()).toEqual(
        [target.userId, sales.userId].sort(),
      );
      current.origin = "https://evil.test";
      expect(await searchPaletteAction(marker)).toEqual({ status: "error" });
    } finally {
      current.actor = null;
      current.origin = "http://127.0.0.1:3300";
    }
  });

  it.each([
    ["a quote", "x' or '1'='1"],
    ["a statement", "'; delete from app.core_profiles; --"],
    ["like wildcards", "%%"],
    ["an underscore", "__"],
  ])("treats %s as plain text", async (_case, text) => {
    const result = await searchPalette(deps(), as(admin), text);
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.records).toEqual([]);
  });

  it("answers limited once the person's searches are used up", async () => {
    const bucket = paletteSearchBucket(as(readonly));
    for (let i = 0; i < paletteSearchLimit.max; i += 1) {
      await rateLimit(bucket, paletteSearchLimit.max, paletteSearchLimit.windowSeconds);
    }
    expect(await searchPalette(deps(), as(readonly), marker)).toEqual({ status: "limited" });
    // Another person keeps searching.
    expect((await searchPalette(deps(), as(admin), marker)).status).toBe("ok");
  });

  it("saves a signed-in person's language as one own-profile operation, and the cookie", async () => {
    current.setCookie.mockClear();
    try {
      current.actor = { kind: "human", userId: readonly.userId };
      expect(await setLanguageAction("en")).toEqual({ status: "saved", locale: "en" });
      const [profile] = await asSystem(
        (tx) => tx<{ locale: string }[]>`
          select locale from app.core_profiles where user_id = ${readonly.userId}
        `,
      );
      expect(profile?.locale).toBe("en");
      const operations = await asSystem(
        (tx) => tx<{ kind: string; actor_type: string; user_id: string }[]>`
          select kind, actor_type, user_id::text from app.core_operations
          where user_id = ${readonly.userId} and subject = 'core.user'
        `,
      );
      expect(operations).toEqual([
        { kind: "profile_self", actor_type: "human", user_id: readonly.userId },
      ]);
      expect(current.setCookie).toHaveBeenCalledWith(
        "woodoo_locale",
        "en",
        expect.objectContaining({ httpOnly: true }),
      );
      // The same language again changes nothing: no second operation.
      expect(await setLanguageAction("en")).toEqual({ status: "saved", locale: "en" });
      // Unknown languages and other sites change nothing.
      expect(await setLanguageAction("ru")).toEqual({ status: "invalid" });
      current.origin = "https://evil.test";
      expect(await setLanguageAction("es")).toEqual({ status: "invalid" });
      current.origin = "http://127.0.0.1:3300";
      const after = await asSystem(
        (tx) => tx<{ n: number }[]>`
          select count(*)::int as n from app.core_operations
          where user_id = ${readonly.userId} and subject = 'core.user'
        `,
      );
      expect(after[0]?.n).toBe(1);

      // A guest: the cookie only.
      current.actor = null;
      current.setCookie.mockClear();
      expect(await setLanguageAction("es")).toEqual({ status: "saved", locale: "es" });
      expect(current.setCookie).toHaveBeenCalledWith("woodoo_locale", "es", expect.anything());
    } finally {
      current.actor = null;
      current.origin = "http://127.0.0.1:3300";
    }
  });
});
