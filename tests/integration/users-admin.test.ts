// User administration (stage 2.6b; DIRECTRICES 1.9, 2.4, 2.6, 2.7, 3.6, 14.1, 14.3): an
// administrator creates users (a password, or the password-setup e-mail through the Auth admin
// API), deactivates them — their sessions end and their access keys stop at once, on every path —
// reactivates them and sends password reset e-mails. Everyone else is refused through the
// service, the server actions and the database. The last active admin stays one on every path.
import { randomBytes, randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { authenticate } from "@/core/auth/authenticate";
import { supabaseGateway } from "@/core/auth/gateway";
import { lookupSession } from "@/core/auth/session-store";
import { createAuthClientWith, type CookieToSet } from "@/core/auth/supabase-client";
import { closeDb, withActor, type Actor, type Tx } from "@/core/db";
import { applyActor } from "@/core/db/actor";
import { createEngine, type Engine } from "@/core/engine";
import { createKey, reenableKey, verifyKey } from "@/core/keys";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { RecordError, readOperation } from "@/core/records";
import { translateWriteError } from "@/core/records/db-errors";
import { UsersError } from "@/core/users/errors";
import { canManageUsers, createUser, sendPasswordReset, setUserActive } from "@/core/users/service";
import {
  createUserForView,
  sendPasswordResetForView,
  setUserActiveForView,
} from "@/core/users/view";
import { createViewContext } from "@/core/views/format";
import { applyUndoForView, previewUndoForView } from "@/core/views/record-actions";
import es from "@/messages/es.json";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { latestMail, linkIn } from "@/tests/helpers/mail";

// The server actions run as whoever `current.actor` is; Next.js request APIs are replaced.
const current = vi.hoisted(() => ({
  actor: null as null | { kind: "human"; userId: string },
  engine: null as unknown,
  origin: "http://127.0.0.1:3300",
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.actor) throw new Error("no user");
    return { actor: current.actor, user: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: current.origin }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import {
  createUserAction,
  sendPasswordResetAction,
  setUserActiveAction,
} from "@/app/_server/users-actions";

const translate = (key: string, params?: Record<string, string | number>) => {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));
};
const context = createViewContext("es", translate);
const origin = "http://127.0.0.1:3300";

/** A password that meets the policy, different on every call. */
const freshSecret = () => `Clave-${randomBytes(6).toString("hex")}-9a`;
const freshEmail = (label: string) => `alta-${label}-${randomBytes(4).toString("hex")}@woodoo.test`;

function jar() {
  const cookies = new Map<string, CookieToSet>();
  return {
    getAll: () => [...cookies.values()].map(({ name, value }) => ({ name, value })),
    setAll: (list: CookieToSet[]) => {
      for (const cookie of list) {
        if (cookie.value) cookies.set(cookie.name, cookie);
        else cookies.delete(cookie.name);
      }
    },
  };
}

async function insertSession(userId: string): Promise<string> {
  const id = randomUUID();
  await fixtureDb()`
    insert into auth.sessions (id, user_id, created_at, updated_at)
    values (${id}, ${userId}, now(), now())
  `;
  return id;
}

async function profileOf(userId: string) {
  const [row] = await fixtureDb()<
    { display_name: string; role: string; locale: string; is_active: boolean }[]
  >`select display_name, role, locale, is_active from app.core_profiles where user_id = ${userId}`;
  return row;
}

async function accountByEmail(email: string): Promise<string | undefined> {
  const [row] = await fixtureDb()<
    { id: string }[]
  >`select id::text from auth.users where email = ${email}`;
  return row?.id;
}

describe.skipIf(skipDb)("user administration", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  const created: string[] = [];
  const extra: TestUser[] = [];

  beforeAll(async () => {
    engine = await createEngine([], { moduleState: createMemoryModuleStateStore() });
    current.engine = engine;
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    sales = await createTestUser("sales");
  });

  afterAll(async () => {
    if (created.length > 0) {
      await asSystem((tx) => tx`delete from auth.users where id in ${tx(created)}`);
    }
    await deleteTestUsers([admin, manager, sales, ...extra]);
    await closeFixtureDb();
    await closeDb();
  });

  // A fresh actor object per call: `can` caches per actor object (one per request in the app).
  const as = (user: TestUser): Actor => ({ kind: "human", userId: user.userId });

  describe("create", () => {
    it("creates a user with a password: account, profile, one operation by the admin; they sign in", async () => {
      const email = freshEmail("clave");
      const chosen = freshSecret();
      const result = await createUser(
        engine,
        as(admin),
        {
          email,
          displayName: "Lucía Pérez",
          role: "sales",
          locale: "en",
          access: "password",
          password: chosen,
        },
        origin,
      );
      created.push(result.userId);
      expect(result).toMatchObject({ invited: false, operationId: expect.any(String) });
      expect(await profileOf(result.userId)).toEqual({
        display_name: "Lucía Pérez",
        role: "sales",
        locale: "en",
        is_active: true,
      });
      const operation = await withActor(as(admin), (tx) =>
        readOperation(tx, result.operationId as string),
      );
      expect(operation).toMatchObject({
        kind: "save",
        subject: "core.user",
        userId: admin.userId,
        actorType: "human",
        status: "applied",
        summary: { key: "operations.summary.userCreated" },
      });
      // Its undo is refused (a profile is never deleted): no Undo is offered for a creation.
      const undo = await previewUndoForView(engine, as(admin), result.operationId, context);
      expect(undo.status).toBe("refused");

      const gateway = supabaseGateway(createAuthClientWith(jar()));
      expect((await gateway.signInWithPassword(email, chosen)).ok).toBe(true);
    });

    it("invites a user: the password-setup e-mail leads to /reset-password; they choose a password and sign in", async () => {
      const email = freshEmail("invitada");
      const result = await createUser(
        engine,
        as(admin),
        { email, displayName: "Marta Gil", role: "warehouse", locale: "es", access: "invite" },
        origin,
      );
      created.push(result.userId);
      expect(result.invited).toBe(true);

      const mail = await latestMail(email);
      expect(mail.subject).toContain(es.email.invite.subject);
      expect(mail.html).toContain(es.email.invite.intro);
      const link = linkIn(mail.html, "token_hash=");
      expect(`${link.origin}${link.pathname}`).toBe(`${origin}/reset-password`);
      expect(link.searchParams.get("type")).toBe("invite");
      const tokenHash = link.searchParams.get("token_hash") as string;

      const chosen = freshSecret();
      const cookies = jar();
      const gateway = supabaseGateway(createAuthClientWith(cookies));
      expect(await gateway.verifyRecovery(tokenHash, "invite")).toEqual({ ok: true });
      expect(await gateway.updatePassword(chosen)).toEqual({ ok: true });
      await gateway.signOut("global");

      const fresh = supabaseGateway(createAuthClientWith(jar()));
      const signedIn = await fresh.signInWithPassword(email, chosen);
      expect(signedIn.ok).toBe(true);
      // And the session check of every request lets them in.
      const auth = await authenticate({
        readClaims: async () => signedIn.claims,
        lookupSession,
        now: Date.now,
      });
      expect(auth.ok && auth.context.user.role).toBe("warehouse");
    });

    it("creates one account for two invitations of the same e-mail at once; the other is told it is taken", async () => {
      const email = freshEmail("carrera");
      const input = {
        email,
        displayName: "Carrera",
        role: "readonly",
        locale: "es",
        access: "invite",
      };
      const results = await Promise.allSettled([
        createUser(engine, as(admin), input, origin),
        createUser(engine, as(admin), input, origin),
      ]);
      const won = results.filter((r) => r.status === "fulfilled");
      const lost = results.filter((r) => r.status === "rejected");
      for (const result of won)
        created.push((result as PromiseFulfilledResult<{ userId: string }>).value.userId);
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect((lost[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "invalid",
        issues: [{ field: "email", messageKey: "users.errors.emailTaken" }],
      });
      // The account that exists is the one with the profile.
      expect(await accountByEmail(email)).toBe(
        (won[0] as PromiseFulfilledResult<{ userId: string }>).value.userId,
      );
    });

    it("removes the new account when its profile cannot be written", async () => {
      const email = freshEmail("sin-perfil");
      const failing = {
        ...engine,
        records: {
          ...engine.records,
          insertInternal: async () => {
            throw new RecordError("invalid", { subject: "core.user" });
          },
        },
      } as Engine;
      await expect(
        createUser(
          failing,
          as(admin),
          { email, displayName: "Sin perfil", role: "readonly", locale: "es", access: "invite" },
          origin,
        ),
      ).rejects.toMatchObject({ code: "invalid" });
      // No account without a profile is left behind: the e-mail is free again.
      expect(await accountByEmail(email)).toBeUndefined();

      // A profile that exists already for the id means the account is not this call's: kept.
      const kept = freshEmail("ajena");
      const conflicting = {
        ...engine,
        records: {
          ...engine.records,
          insertInternal: async () => {
            throw new RecordError("conflict", { subject: "core.user" });
          },
        },
      } as Engine;
      await expect(
        createUser(
          conflicting,
          as(admin),
          { email: kept, displayName: "Ajena", role: "readonly", locale: "es", access: "invite" },
          origin,
        ),
      ).rejects.toMatchObject({ code: "conflict" });
      const keptId = await accountByEmail(kept);
      expect(keptId).toEqual(expect.any(String));
      created.push(keptId as string);
    });

    it("refuses a taken e-mail and bad input under their fields, and leaves no account behind", async () => {
      const email = freshEmail("doble");
      const first = await createUser(
        engine,
        as(admin),
        { email, displayName: "Uno", role: "readonly", locale: "es", access: "invite" },
        origin,
      );
      created.push(first.userId);
      await expect(
        createUser(
          engine,
          as(admin),
          {
            email: email.toUpperCase(),
            displayName: "Dos",
            role: "readonly",
            locale: "es",
            access: "invite",
          },
          origin,
        ),
      ).rejects.toMatchObject({
        code: "invalid",
        issues: [{ field: "email", messageKey: "users.errors.emailTaken" }],
      });

      const bad = await createUserForView(
        engine,
        as(admin),
        {
          email: "no-es-un-correo",
          displayName: " ",
          role: "jefe",
          locale: "fr",
          access: "password",
          password: "corta",
        },
        origin,
        context,
      );
      expect(bad).toMatchObject({
        status: "error",
        fieldErrors: {
          email: [es.validation.emailInvalid],
          displayName: [es.validation.required],
          role: [es.validation.invalidChoice],
          locale: [es.validation.invalidChoice],
        },
      });
      // The password is checked once the access mode is valid.
      const short = await createUserForView(
        engine,
        as(admin),
        {
          email: freshEmail("corta"),
          displayName: "Corta",
          role: "sales",
          locale: "es",
          access: "password",
          password: "corta",
        },
        origin,
        context,
      );
      expect(short.fieldErrors?.password).toEqual([
        es.validation.passwordTooShort.replace("{min}", "12"),
      ]);
      expect(await accountByEmail("no-es-un-correo")).toBeUndefined();

      const taken = await createUserForView(
        engine,
        as(admin),
        { email, displayName: "Tres", role: "readonly", locale: "es", access: "invite" },
        origin,
        context,
      );
      expect(taken.fieldErrors?.email).toEqual([es.users.errors.emailTaken]);
    });

    it("gives a new profile the company's default language when none is given (column default)", async () => {
      // The current default (this file runs next to others and never changes it; the exclusive
      // settings test changes it and checks a profile follows).
      const [{ language } = { language: "" }] = await fixtureDb()<{ language: string }[]>`
        select app.default_language() as language
      `;
      // No locale written: the column default decides.
      const user = await createTestUser("readonly", { locale: null });
      extra.push(user);
      expect((await profileOf(user.userId))?.locale).toBe(language);
      const [column] = await fixtureDb()<{ expression: string }[]>`
        select pg_get_expr(d.adbin, d.adrelid) as expression
        from pg_attrdef d
        join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        where d.adrelid = 'app.core_profiles'::regclass and a.attname = 'locale'
      `;
      expect(column?.expression).toContain("default_language()");
    });
  });

  describe("refused to everyone who does not administer users", () => {
    it.each(["manager", "sales"] as const)(
      "%s: refused by the service, the server actions and the database",
      async (role) => {
        const user = role === "manager" ? manager : sales;
        expect(await canManageUsers(as(user))).toBe(false);
        expect(await canManageUsers(as(admin))).toBe(true);
        const email = freshEmail(`intruso-${role}`);
        const input = {
          email,
          displayName: "Intrusa",
          role: "admin",
          locale: "es",
          access: "invite",
        };
        await expect(createUser(engine, as(user), input, origin)).rejects.toBeInstanceOf(
          PermissionError,
        );
        await expect(setUserActive(engine, as(user), admin.userId, false)).rejects.toBeInstanceOf(
          PermissionError,
        );
        await expect(
          sendPasswordReset(engine, as(user), admin.userId, origin),
        ).rejects.toBeInstanceOf(PermissionError);

        current.actor = { kind: "human", userId: user.userId };
        try {
          expect(await createUserAction(input)).toMatchObject({
            status: "error",
            message: "errors.permissions.forbidden",
          });
          expect(await setUserActiveAction(admin.userId, false)).toMatchObject({
            status: "error",
            message: "errors.permissions.forbidden",
          });
          expect(await sendPasswordResetAction(admin.userId)).toMatchObject({
            status: "error",
            message: "errors.permissions.forbidden",
          });
        } finally {
          current.actor = null;
        }
        expect(await accountByEmail(email)).toBeUndefined();

        // Directly in the database: no profile insert, no update of someone else's profile, no
        // operation on core.user.
        const target = randomUUID();
        await fixtureDb()`
          insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
          values (${target}, '00000000-0000-0000-0000-000000000000', 'authenticated',
            'authenticated', ${`sql-${target}@woodoo.test`}, now(), now())
        `;
        try {
          await expect(
            withActor(
              as(user),
              (tx) => tx`
                insert into app.core_profiles (user_id, display_name, role)
                values (${target}, 'Colada', 'admin')
              `,
            ),
          ).rejects.toMatchObject({ code: "42501" });
          const changed = await withActor(
            as(user),
            (tx) => tx`
              update app.core_profiles set is_active = false where user_id = ${admin.userId}
              returning user_id
            `,
          );
          expect(changed).toEqual([]);
          await expect(
            withActor(as(user), (tx) => tx`select app.operation_begin('save', 'core.user')`),
          ).rejects.toMatchObject({ code: "42501" });
        } finally {
          await asSystem((tx) => tx`delete from auth.users where id = ${target}`);
        }
        expect((await profileOf(admin.userId))?.is_active).toBe(true);
      },
    );

    it("refuses actions from another origin before anything else", async () => {
      current.actor = { kind: "human", userId: admin.userId };
      current.origin = "https://evil.example";
      try {
        expect((await createUserAction({})).message).toBe("views.errors.generic");
        expect((await setUserActiveAction(sales.userId, false)).message).toBe(
          "views.errors.generic",
        );
        expect((await sendPasswordResetAction(sales.userId)).message).toBe("views.errors.generic");
      } finally {
        current.actor = null;
        current.origin = origin;
      }
      expect((await profileOf(sales.userId))?.is_active).toBe(true);
    });
  });

  describe("deactivate and reactivate", () => {
    it("ends the user's sessions and disables their keys at once; reactivation brings neither back", async () => {
      const target = await createTestUser("manager");
      extra.push(target);
      const sessionId = await insertSession(target.userId);
      const key = await createKey(as(target), "mcp", "Escritorio");
      expect(await verifyKey(key.plaintext, "mcp")).not.toBeNull();
      const claims = {
        sub: target.userId,
        session_id: sessionId,
        exp: Math.floor(Date.now() / 1000) + 600,
        role: "authenticated",
      };
      const request = () =>
        authenticate({ readClaims: async () => claims, lookupSession, now: Date.now });
      expect((await request()).ok).toBe(true);

      const state = await setUserActiveForView(engine, as(admin), target.userId, false, context);
      expect(state).toMatchObject({
        status: "done",
        message: es.users.actions.deactivated,
        operationId: expect.any(String),
      });
      // The open session is refused at its next request; the key no longer verifies.
      expect(await request()).toEqual({ ok: false, reason: "session-ended" });
      const [sessions] = await fixtureDb()<{ n: number }[]>`
        select count(*)::int as n from auth.sessions where user_id = ${target.userId}
      `;
      expect(sessions?.n).toBe(0);
      expect(await verifyKey(key.plaintext, "mcp")).toBeNull();
      const [stored] = await fixtureDb()<{ disabled_at: Date | null }[]>`
        select disabled_at from app.core_access_keys where id = ${key.key.id}
      `;
      expect(stored?.disabled_at).toBeInstanceOf(Date);

      await setUserActive(engine, as(admin), target.userId, true);
      expect((await profileOf(target.userId))?.is_active).toBe(true);
      expect(await request()).toEqual({ ok: false, reason: "session-ended" });
      expect(await verifyKey(key.plaintext, "mcp")).toBeNull();

      // Only the owner re-enables a disabled key — an administrator may not.
      await expect(
        withActor(as(admin), async (tx) => {
          await tx`update app.core_access_keys set disabled_at = null where id = ${key.key.id}`;
        }),
      ).rejects.toMatchObject({
        code: "42501",
        message: expect.stringMatching(/owner re-enables/),
      });
      expect(await reenableKey(as(admin), key.key.id)).toBe(false);
      expect(await reenableKey(as(target), key.key.id)).toBe(true);
      expect(await verifyKey(key.plaintext, "mcp")).not.toBeNull();
    });

    it("is undoable: the undo reactivates, and its preview says what it cannot bring back", async () => {
      const target = await createTestUser("sales");
      extra.push(target);
      const saved = await setUserActive(engine, as(admin), target.userId, false);
      expect(saved.changed).toBe(true);
      // Nothing to change the second time.
      expect((await setUserActive(engine, as(admin), target.userId, false)).changed).toBe(false);

      const preview = await previewUndoForView(engine, as(admin), saved.operationId, context);
      expect(preview.status).toBe("ready");
      expect(preview.notes).toEqual([es.users.undo.reactivates]);
      const applied = await applyUndoForView(
        engine,
        as(admin),
        { token: preview.token, count: preview.count },
        context,
      );
      expect(applied.status).toBe("applied");
      expect((await profileOf(target.userId))?.is_active).toBe(true);

      // A reactivation's undo deactivates again, and says so.
      const again = await setUserActive(engine, as(admin), target.userId, false);
      const back = await setUserActive(engine, as(admin), target.userId, true);
      expect(again.changed && back.changed).toBe(true);
      const redo = await previewUndoForView(engine, as(admin), back.operationId, context);
      expect(redo.notes).toEqual([es.users.undo.deactivates]);
    });

    it("refuses an id that is not a user's, through the view as a localized message", async () => {
      expect(
        await setUserActiveForView(engine, as(admin), "no-es-un-id", false, context),
      ).toMatchObject({ status: "error", message: es.errors.records.notFound });
      await expect(setUserActive(engine, as(admin), randomUUID(), false)).rejects.toBeInstanceOf(
        RecordError,
      );
    });
  });

  describe("password reset e-mail", () => {
    it("sends the reset e-mail to an active user, never to an inactive one", async () => {
      // A real account (Supabase Auth sends e-mails only for accounts it created).
      const email = freshEmail("olvido");
      const { userId } = await createUser(
        engine,
        as(admin),
        {
          email,
          displayName: "Olvido",
          role: "readonly",
          locale: "es",
          access: "password",
          password: freshSecret(),
        },
        origin,
      );
      created.push(userId);
      const target = { userId };
      expect(
        await sendPasswordResetForView(engine, as(admin), target.userId, origin, context),
      ).toEqual({ status: "done", message: es.users.actions.resetSent });
      const mail = await latestMail(email);
      const link = linkIn(mail.html, "token_hash=");
      expect(`${link.origin}${link.pathname}`).toBe(`${origin}/reset-password`);
      expect(link.searchParams.get("type")).toBe("recovery");

      await setUserActive(engine, as(admin), target.userId, false);
      await expect(
        sendPasswordReset(engine, as(admin), target.userId, origin),
      ).rejects.toBeInstanceOf(UsersError);
      expect(
        await sendPasswordResetForView(engine, as(admin), target.userId, origin, context),
      ).toEqual({ status: "error", message: es.users.errors.inactive });
      expect(
        await sendPasswordResetForView(engine, as(admin), randomUUID(), origin, context),
      ).toEqual({ status: "error", message: es.errors.records.notFound });
    });
  });

  describe("the last active admin (DIRECTRICES 2.6, every path)", () => {
    // Deterministic whatever other test files do: one transaction that locks the profiles,
    // leaves only this file's two admins active, tries every path, and is rolled back.
    class Rollback extends Error {}

    it("is never deactivated, demoted or deleted — direct SQL, a form save, an undo, a cascade", async () => {
      const first = await createTestUser("admin");
      const second = await createTestUser("readonly");
      extra.push(first, second);
      const outcome: Record<string, { code?: string; constraint?: string } | "ok"> = {};

      await fixtureDb()
        .begin(async (tx) => {
          await tx`lock table app.core_profiles in exclusive mode`;
          await tx`select set_config('app.actor_type', 'system', true)`;
          await tx`
            update app.core_profiles set is_active = false
            where role = 'admin' and is_active and user_id <> ${first.userId}
          `;
          const attempt = async (
            name: string,
            actor: Actor | "system",
            query: () => Promise<unknown>,
          ) => {
            await tx`savepoint attempt`;
            try {
              if (actor === "system") await tx`select set_config('app.actor_type', 'system', true)`;
              else await applyActor(tx as unknown as Tx, actor);
              await query();
              outcome[name] = "ok";
              await tx`release savepoint attempt`;
            } catch (error) {
              const { code, constraint_name: constraint } = error as {
                code?: string;
                constraint_name?: string;
              };
              outcome[name] = { code, ...(constraint ? { constraint } : {}) };
              await tx`rollback to savepoint attempt`;
            }
          };
          const asFirst = as(first);
          const asSecond = as(second);
          const op = () => tx`select app.operation_begin('save', 'core.user')`;

          await attempt("deactivateSelf", asFirst, async () => {
            await op();
            await tx`update app.core_profiles set is_active = false where user_id = ${first.userId}`;
          });
          await attempt("demoteSelf", asFirst, async () => {
            await op();
            await tx`update app.core_profiles set role = 'manager' where user_id = ${first.userId}`;
          });
          await attempt(
            "directSql",
            "system",
            () =>
              tx`update app.core_profiles set role = 'sales', is_active = false where user_id = ${first.userId}`,
          );
          await attempt(
            "deleteProfile",
            "system",
            () => tx`delete from app.core_profiles where user_id = ${first.userId}`,
          );
          await attempt(
            "deleteAccount",
            "system",
            () => tx`delete from auth.users where id = ${first.userId}`,
          );

          // The undo path: first promotes second (op 1); second, an admin now, deactivates first;
          // second then undoes op 1 — that would leave no admin.
          let promotion = "";
          await attempt("promote", asFirst, async () => {
            const [row] = await tx<
              { id: string }[]
            >`select app.operation_begin('save', 'core.user') as id`;
            promotion = (row as { id: string }).id;
            await tx`update app.core_profiles set role = 'admin' where user_id = ${second.userId}`;
            await tx`select app.operation_finish(${promotion}, 'applied')`;
          });
          await attempt("deactivateOther", asSecond, async () => {
            const [row] = await tx<
              { id: string }[]
            >`select app.operation_begin('save', 'core.user') as id`;
            await tx`update app.core_profiles set is_active = false where user_id = ${first.userId}`;
            await tx`select app.operation_finish(${(row as { id: string }).id}, 'applied')`;
          });
          await attempt("undoPromotion", asSecond, async () => {
            await tx`select app.operation_begin('undo', 'core.user', '{}'::jsonb, ${promotion})`;
            await tx`update app.core_profiles set role = 'readonly' where user_id = ${second.userId}`;
          });
          throw new Rollback();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Rollback)) throw error;
        });

      const lastAdmin = { code: "23514", constraint: "core_profiles_last_admin" };
      expect(outcome).toEqual({
        deactivateSelf: lastAdmin,
        demoteSelf: lastAdmin,
        directSql: lastAdmin,
        deleteProfile: lastAdmin,
        deleteAccount: lastAdmin,
        promote: "ok",
        deactivateOther: "ok",
        undoPromotion: lastAdmin,
      });
      // Nothing of it stayed.
      expect((await profileOf(first.userId))?.is_active).toBe(true);
      expect((await profileOf(second.userId))?.role).toBe("readonly");
    });

    it("is explained in the person's language wherever the database refuses it", () => {
      const refusal = new postgres.PostgresError({
        message: "the last active admin stays an active admin",
        code: "23514",
        constraint_name: "core_profiles_last_admin",
      } as never);
      const translated = translateWriteError(refusal, "core.user");
      expect(translated).toMatchObject({
        code: "invalid",
        issues: [{ field: "values", messageKey: "users.errors.lastAdmin" }],
      });
      expect(translate("users.errors.lastAdmin")).toBe(es.users.errors.lastAdmin);
    });
  });
});
