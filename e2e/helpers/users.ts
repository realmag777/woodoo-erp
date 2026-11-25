// Extra profiles for the users list e2e tests: written straight into the local database as a
// system job (actor type `system`, the profile table is audited), removed afterwards. They have
// no password and never sign in; they only fill the list (search, filters, pages, CSV).
import { randomBytes, randomUUID } from "node:crypto";

import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeUsersDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

export interface SeededUser {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: string;
}

/** A short tag that makes this run's users findable by search. */
export function runTag(): string {
  return `e2e${randomBytes(3).toString("hex")}`;
}

/** Creates auth users with profiles (names as given: include the tag to find them). */
export async function seedUsers(
  tag: string,
  entries: readonly { name: string; role: string }[],
): Promise<SeededUser[]> {
  const users = entries.map((entry) => ({
    id: randomUUID(),
    displayName: entry.name,
    email: `${tag}-${randomBytes(3).toString("hex")}@woodoo.test`,
    role: entry.role,
  }));
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    for (const user of users) {
      await tx`
        insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
        values (${user.id}, '00000000-0000-0000-0000-000000000000', 'authenticated',
          'authenticated', ${user.email}, now(), now())
      `;
      await tx`
        insert into app.core_profiles (user_id, display_name, role, locale, is_active)
        values (${user.id}, ${user.displayName}, ${user.role}, 'es', true)
      `;
    }
  });
  return users;
}

export async function deleteSeededUsers(users: readonly SeededUser[]): Promise<void> {
  if (users.length === 0) return;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`delete from auth.users where id in ${tx(users.map((user) => user.id))}`;
  });
}

/** The current role of a profile (to check that nothing changed). */
export async function roleOf(userId: string): Promise<string | undefined> {
  const [row] = await db()<{ role: string }[]>`
    select role from app.core_profiles where user_id = ${userId}
  `;
  return row?.role;
}

/** The id of a demo user by e-mail. */
export async function userIdByEmail(email: string): Promise<string> {
  const [row] = await db()<{ id: string }[]>`select id from auth.users where email = ${email}`;
  if (!row) throw new Error(`no user ${email}`);
  return row.id;
}

/** The current display name of a profile. */
export async function displayNameOf(userId: string): Promise<string | undefined> {
  const [row] = await db()<{ display_name: string }[]>`
    select display_name from app.core_profiles where user_id = ${userId}
  `;
  return row?.display_name;
}

/** Active profiles with the admin role (the last-admin test runs only when it is the demo one). */
export async function activeAdminCount(): Promise<number> {
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from app.core_profiles where role = 'admin' and is_active
  `;
  return row?.n ?? 0;
}

/** Forgets one rate-limit bucket (stored as the sha256 of its name, core/rate-limit). */
export async function clearRateLimit(bucketHash: string): Promise<void> {
  await db()`delete from app.core_rate_limits where bucket = ${bucketHash}`;
}

/**
 * Removes the accounts a run created through the UI (e-mails `<tag>-…`). Their profiles go with
 * them (foreign key); the profile table is audited: a system job.
 */
export async function deleteUsersByTag(tag: string): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`delete from auth.users where email like ${`${tag}-%`}`;
  });
}

/** The newest audit entry of a record (its id), as the database has it. */
export async function lastAuditEntryOf(subject: string, recordId: string): Promise<string> {
  const [row] = await db()<{ id: string }[]>`
    select id::text from app.core_audit_log
    where subject = ${subject} and record_id = ${recordId}
    order by id desc limit 1
  `;
  if (!row) throw new Error(`no audit entry for ${subject} ${recordId}`);
  return row.id;
}
