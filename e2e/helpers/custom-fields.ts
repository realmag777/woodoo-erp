// Custom field fixtures for e2e tests: read a stored value and remove the definitions a run
// created (as a system job: the table is audited). Definitions keep their key forever in the
// app (a hard delete is a tombstone); tests remove theirs so the local database stays small.
import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeCustomFieldsDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

/** The value of custom field `key` on a user's profile (undefined when absent). */
export async function profileCustomValue(userId: string, key: string): Promise<unknown> {
  const [row] = await db()<{ value: unknown }[]>`
    select custom -> ${key} as value from app.core_profiles where user_id = ${userId}
  `;
  return row?.value ?? undefined;
}

/** The definition of `key` on core.user, or undefined. */
export async function definitionOf(
  key: string,
): Promise<{ archived: boolean; deleted: boolean } | undefined> {
  const [row] = await db()<{ archived: boolean; deleted: boolean }[]>`
    select archived_at is not null as archived, deleted_at is not null as deleted
    from app.core_custom_fields where subject = 'core.user' and key = ${key}
  `;
  return row;
}

/** Removes the run's definitions of core.user whose key starts with `prefix`, and their values. */
export async function removeDefinitions(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    for (const key of keys) {
      await tx`update app.core_profiles set custom = custom - ${key}::text where custom ? ${key}::text`;
    }
    await tx`
      delete from app.core_custom_fields where subject = 'core.user' and key in ${tx(keys)}
    `;
  });
}

/** A custom field of core.user written as a system job (tests remove it with removeDefinitions). */
export async function createUserField(
  key: string,
  type: "date" | "text",
  labels: { es: string; en: string },
): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      insert into app.core_custom_fields (subject, key, type, labels, position)
      values ('core.user', ${key}, ${type}, ${tx.json(labels)},
        (select coalesce(max(position) + 1, 0) from app.core_custom_fields where subject = 'core.user'))
    `;
  });
}
