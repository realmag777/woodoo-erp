// Database helpers of the crm e2e specs: what a run created (named with its run tag) is removed
// afterwards as a system job (the tables are audited), values are read back to check what the
// browser saved (a due date in UTC), and the serial spec changes and restores a role's level and
// the module's state. Local database only (DATABASE_URL).
import postgres from "postgres";

import { contactModel } from "../../modules/crm/models/contact";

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
 * The (role, subject) levels the serial spec e2e/crm-modules.spec.ts lowers for a test, with the
 * level each has by default (from the model definition). Only these pairs are ever put back.
 */
export const loweredLevels = [
  { role: "warehouse", subject: contactModel.subject, level: contactModel.permissions?.warehouse },
] as const;

/**
 * Puts back what the serial spec changes for every other spec — every installed module on (each
 * has a row in app.core_module_state), the levels of `loweredLevels` — in case a run died before
 * its afterAll. Run by the e2e global setup before any project; leaves other overrides alone.
 */
export async function restoreSharedState(): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.core_module_state set enabled = true where not enabled`;
    for (const { role, subject, level } of loweredLevels) {
      await tx`
        update app.core_role_permissions set level = ${level ?? "none"}
        where role = ${role} and subject = ${subject} and level is distinct from ${level ?? "none"}
      `;
    }
  });
}

/** Sets a role's level on a subject (a system write), returning the previous one. */
export async function setRoleLevel(role: string, subject: string, level: string): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [row] = await tx<{ level: string }[]>`
      select level from app.core_role_permissions where role = ${role} and subject = ${subject}
    `;
    await tx`
      update app.core_role_permissions set level = ${level}
      where role = ${role} and subject = ${subject}
    `;
    return row?.level ?? "none";
  });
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
