// Database helpers of the crm e2e specs: what a run created (named with its run tag) is removed
// afterwards as a system job (the tables are audited), values are read back to check what the
// browser saved (a due date in UTC), and the serial spec changes and restores a role's level and
// the module's state. Local database only (DATABASE_URL).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeCrmDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

/** Ids of the minimal seed (modules/crm/seed.mts). */
export const seeded = {
  company: "6a1f1000-0000-4000-8000-000000000001",
  deal: "6a1f1000-0000-4000-8000-000000000021",
} as const;

/** Removes the contacts, deals and activities whose name or title holds `tag`. */
export async function removeCrmRows(tag: string): Promise<void> {
  const pattern = `%${tag}%`;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      delete from app.crm_activities a
      where a.title like ${pattern}
        or a.deal_id in (select id from app.crm_deals where title like ${pattern})
        or a.contact_id in (select id from app.crm_contacts where name like ${pattern})
    `;
    await tx`
      delete from app.crm_deals d
      where d.title like ${pattern}
        or d.contact_id in (select id from app.crm_contacts where name like ${pattern})
    `;
    await tx`update app.crm_contacts set company_id = null where name like ${pattern}`;
    await tx`delete from app.crm_contacts where name like ${pattern}`;
  });
}

/** The stored due instant of an activity, as ISO text in UTC. */
export async function activityDueAt(title: string): Promise<string | undefined> {
  const [row] = await db()<{ due: string }[]>`
    select to_char(due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as due
    from app.crm_activities where title = ${title}
  `;
  return row?.due;
}

/** The stored id of a contact by name. */
export async function contactIdByName(name: string): Promise<string | undefined> {
  const [row] = await db()<{ id: string }[]>`
    select id::text from app.crm_contacts where name = ${name} and deleted_at is null
  `;
  return row?.id;
}

/**
 * What a spec changes that every other spec relies on — a module turned off, a role's level
 * lowered — is written to a journal (e2e/.state/shared-state.json, git-ignored) before the change
 * and removed when the spec has put it back. A run that dies in between leaves the journal; the
 * e2e global setup then puts back exactly what it lists, and only where the state is still what
 * the spec set (a module an admin turned off, an override an admin set, are not touched).
 */
export type SharedChange =
  | { readonly kind: "module"; readonly module: string }
  | {
      readonly kind: "level";
      readonly role: string;
      readonly subject: string;
      readonly before: string;
      readonly set: string;
    };

export const SHARED_STATE_FILE = join(process.cwd(), "e2e", ".state", "shared-state.json");

export function readJournal(): SharedChange[] {
  if (!existsSync(SHARED_STATE_FILE)) return [];
  return JSON.parse(readFileSync(SHARED_STATE_FILE, "utf8")) as SharedChange[];
}

/** Notes a change before a spec makes it. */
export function recordSharedChange(change: SharedChange): void {
  mkdirSync(dirname(SHARED_STATE_FILE), { recursive: true });
  writeFileSync(SHARED_STATE_FILE, JSON.stringify([...readJournal(), change], null, 2));
}

/** The spec put everything back: nothing to restore. */
export function forgetSharedChanges(): void {
  rmSync(SHARED_STATE_FILE, { force: true });
}

/**
 * Puts back `changes` (see SharedChange) as a system job on `connection`. Shared with the Vitest
 * global setup (tests/global-setup.ts), which restores a journal a crashed run left too.
 */
export async function applySharedRestore(
  connection: postgres.Sql,
  changes: readonly SharedChange[],
): Promise<void> {
  if (changes.length === 0) return;
  await connection.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    for (const change of changes) {
      if (change.kind === "module") {
        await tx`
          update app.core_module_state set enabled = true
          where module_id = ${change.module} and not enabled
        `;
      } else {
        await tx`
          update app.core_role_permissions set level = ${change.before}
          where role = ${change.role} and subject = ${change.subject} and level = ${change.set}
        `;
      }
    }
  });
}

/** Puts back what the journal lists (see SharedChange), then forgets it. */
export async function restoreSharedState(): Promise<void> {
  const changes = readJournal();
  if (changes.length > 0) await applySharedRestore(db(), changes);
  forgetSharedChanges();
}

/** Turns a module off for a spec (a system write), noted in the journal first. */
export async function disableModuleForSpec(moduleId: string): Promise<void> {
  recordSharedChange({ kind: "module", module: moduleId });
  await setModuleState(moduleId, false);
}

/** Lowers a role's level for a spec (a system write), noted in the journal first. */
export async function lowerLevelForSpec(role: string, subject: string, level: string) {
  const [row] = await db()<{ level: string }[]>`
    select level from app.core_role_permissions where role = ${role} and subject = ${subject}
  `;
  recordSharedChange({ kind: "level", role, subject, before: row?.level ?? "none", set: level });
  await setRoleLevel(role, subject, level);
}

/** Turns a module on or off straight in the database (the safety net of the serial spec). */
export async function setModuleState(moduleId: string, enabled: boolean): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.core_module_state set enabled = ${enabled} where module_id = ${moduleId}`;
  });
}

/** Sets a profile's language (a system write). */
export async function setProfileLocale(userId: string, locale: "es" | "en"): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.core_profiles set locale = ${locale} where user_id = ${userId}`;
  });
}

/** Sets a role's level on a subject (a system write). */
async function setRoleLevel(role: string, subject: string, level: string): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      update app.core_role_permissions set level = ${level}
      where role = ${role} and subject = ${subject}
    `;
  });
}

/** The pipeline stages of the migration, by name. */
export const stageIds = {
  Nuevo: "6a1f0000-0000-4000-8000-000000000001",
  Calificado: "6a1f0000-0000-4000-8000-000000000002",
  Propuesta: "6a1f0000-0000-4000-8000-000000000003",
  Ganado: "6a1f0000-0000-4000-8000-000000000004",
  Perdido: "6a1f0000-0000-4000-8000-000000000005",
} as const;

/** Deals of the seeded company in a stage (a system write); their ids, in order. */
export async function seedDeals(
  titles: readonly string[],
  stage: keyof typeof stageIds,
  value = 1_000_00,
): Promise<string[]> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const ids: string[] = [];
    for (const title of titles) {
      const [row] = await tx<{ id: string }[]>`
        insert into app.crm_deals (title, contact_id, stage_id, expected_value)
        values (${title}, ${seeded.company}::uuid, ${stageIds[stage]}::uuid, ${value})
        returning id::text
      `;
      ids.push((row as { id: string }).id);
    }
    return ids;
  });
}

/** A deal's stage name and lost reason. */
export async function dealState(id: string) {
  const [row] = await db()<{ stage: string; lost_reason: string | null }[]>`
    select s.name as stage, d.lost_reason from app.crm_deals d
    join app.crm_stages s on s.id = d.stage_id where d.id = ${id}::uuid
  `;
  return row;
}

/** An activity assigned to a demo user by e-mail (a system write); its id. */
export async function seedActivity(title: string, email: string, due: Date): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [row] = await tx<{ id: string }[]>`
      insert into app.crm_activities (kind, title, due_at, assigned_to, contact_id)
      select 'task', ${title}, ${due.toISOString()}::timestamptz, u.id, ${seeded.company}::uuid
      from auth.users u where lower(u.email) = lower(${email})
      returning id::text
    `;
    return (row as { id: string }).id;
  });
}

/** Whether an activity is done. */
export async function activityIsDone(id: string): Promise<boolean | undefined> {
  const [row] = await db()<{ done: boolean }[]>`
    select done from app.crm_activities where id = ${id}::uuid
  `;
  return row?.done;
}
