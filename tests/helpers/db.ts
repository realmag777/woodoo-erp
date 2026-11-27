// Fixtures for tests against the LOCAL Supabase database (DIRECTRICES 8.3), through the pooler
// in transaction mode (DATABASE_URL), like the app. The fixture connection runs as the
// connection's own role to create and remove test users; it is test code only and never
// shipped (the app's privileged path is withSystem, see docs/service-role-usage.md).
import { randomUUID } from "node:crypto";

import postgres, { type Sql } from "postgres";

import type { Actor } from "@/core/db";
import { computePermissionDefaults, type Role } from "@/core/permissions";
import { modules } from "@/modules";

/** Set SKIP_SUPABASE_TESTS=1 only where the local stack cannot be reached at all. */
export const skipDb = process.env.SKIP_SUPABASE_TESTS === "1";

let fixtureSql: Sql | undefined;

export function fixtureDb(): Sql {
  if (!fixtureSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set: run `npm run env:local`");
    fixtureSql = postgres(url, { prepare: false, max: 4, onnotice: () => {} });
  }
  return fixtureSql;
}

export async function closeFixtureDb(): Promise<void> {
  const sql = fixtureSql;
  fixtureSql = undefined;
  await sql?.end({ timeout: 5 });
}

/**
 * Runs fixture writes as a system job (actor type `system`): audited tables (core_profiles since
 * 2.4) refuse writes without actor context (DIRECTRICES 3.4).
 */
export async function asSystem<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return fixtureDb().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** The permission defaults of the real module list, as `npm run db:sync-permissions` writes them. */
export const moduleDefaults = () => computePermissionDefaults(modules);

export interface TestUser {
  readonly userId: string;
  readonly actor: Actor & { kind: "human" };
}

/**
 * Creates an auth user with a profile. Remove it with deleteTestUsers (cascades keys too). The
 * profile's language is explicit ("es" unless given): a test's starting state never follows the
 * company default, which another test file may be changing. `locale: null` leaves the column out,
 * so the profile takes the column default (the company default language) — for the tests of that
 * default only.
 */
export async function createTestUser(
  role: Role,
  options: { active?: boolean; locale?: "es" | "en" | null } = {},
) {
  const userId = randomUUID();
  const sql = fixtureDb();
  await sql`
    insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
    values (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${`test-${userId}@woodoo.test`}, now(), now())
  `;
  const active = options.active ?? true;
  await asSystem((tx) =>
    options.locale === null
      ? tx`
          insert into app.core_profiles (user_id, display_name, role, is_active)
          values (${userId}, ${`Prueba ${role}`}, ${role}, ${active})
        `
      : tx`
          insert into app.core_profiles (user_id, display_name, role, locale, is_active)
          values (${userId}, ${`Prueba ${role}`}, ${role}, ${options.locale ?? "es"}, ${active})
        `,
  );
  const user: TestUser = { userId, actor: { kind: "human", userId } };
  return user;
}

export async function deleteTestUsers(users: readonly TestUser[]): Promise<void> {
  const ids = users.map((user) => user.userId);
  if (ids.length === 0) return;
  // The profile goes with the user (foreign key) and is audited: delete as a system job.
  await asSystem((tx) => tx`delete from auth.users where id in ${tx(ids)}`);
}

export async function setProfile(
  user: TestUser,
  changes: { role?: Role; active?: boolean },
): Promise<void> {
  await asSystem(async (tx) => {
    if (changes.role) {
      await tx`update app.core_profiles set role = ${changes.role} where user_id = ${user.userId}`;
    }
    if (changes.active !== undefined) {
      await tx`
        update app.core_profiles set is_active = ${changes.active} where user_id = ${user.userId}
      `;
    }
  });
}

/**
 * Writes a key row directly (any map, even one createKey would refuse) and returns its id. The
 * secret is not usable: these keys are for app.can and RLS tests through a forged actor.
 */
export async function insertKey(
  owner: TestUser,
  type: "mcp" | "rest",
  permissions: object,
  extra: { revoked?: boolean; expired?: boolean } = {},
): Promise<string> {
  const sql = fixtureDb();
  const prefix = Math.random().toString(36).slice(2, 10).padEnd(8, "x");
  const [row] = await sql<{ id: string }[]>`
    insert into app.core_access_keys
      (user_id, type, name, prefix, secret_hash, permissions, revoked_at, expires_at)
    values (${owner.userId}, ${type}, 'prueba', ${prefix}, ${Buffer.alloc(32, 1)},
      ${sql.json(permissions as Record<string, never>)},
      ${extra.revoked ? new Date() : null},
      ${extra.expired ? new Date(Date.now() - 60_000) : null})
    returning id
  `;
  return row?.id ?? "";
}

/** A subject name no other test uses, e.g. for fixture model permissions. */
export function uniqueSubject(prefix = "t"): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

/**
 * Declares a fixture subject and writes role levels for it; remove it with deleteSubjects. Models
 * are usable by keys unless `keyAllowed: false` (as the sync declares them by default); a model
 * with `timeline: true` has a timeline, as a model with a record page (stage 2.8); one with
 * `people: true` names its people (app.subject_people), as a model with a relation to people.
 */
export async function grantSubject(
  subject: string,
  kind: "model" | "capability",
  levels: Partial<Record<Role, string>>,
  options: { keyAllowed?: boolean; timeline?: boolean; people?: boolean } = {},
): Promise<void> {
  const rows = Object.entries(levels).map(([role, level]) => ({ role, subject, kind, level }));
  // Role permissions are audited (2.6b): fixture writes run as a system job.
  await asSystem(async (tx) => {
    await tx`
      insert into app.core_permission_subjects (subject, kind, key_allowed, timeline, people)
      values (${subject}, ${kind}, ${options.keyAllowed ?? kind === "model"},
        ${options.timeline ?? false}, ${options.people ?? false})
      on conflict (subject) do nothing
    `;
    if (rows.length === 0) return;
    await tx`
      insert into app.core_role_permissions (role, subject, kind, level, source)
      select r.role, r.subject, r.kind, r.level, 'override'
      from jsonb_to_recordset(${tx.json(rows)}) as r(role text, subject text, kind text, level text)
      on conflict (role, subject) do update set level = excluded.level
    `;
  });
}

export async function deleteSubjects(subjects: readonly string[]): Promise<void> {
  if (subjects.length === 0) return;
  // Role rows go with their subject (foreign key, on delete cascade), audited: a system job.
  await asSystem(
    (tx) => tx`delete from app.core_permission_subjects where subject in ${tx(subjects)}`,
  );
}

/**
 * Puts every invoice counter back to the highest number still on an invoice of its series and year
 * (a system write; a counter left at 0 goes): after a test removed the invoices it issued, the next
 * real invoice follows the last one kept, with no gap (DIRECTRICES 9.2). Never below a number in
 * use, so never a repeat.
 */
export async function resetInvoiceCounters(tx: postgres.TransactionSql): Promise<void> {
  await tx`
    update app.invoicing_series_counters c
    set last_number = coalesce((
      select max(i.number_seq) from app.invoicing_invoices i
      where i.series = c.series and i.number_year = c.year
    ), 0)
  `;
  await tx`delete from app.invoicing_series_counters where last_number = 0`;
}
